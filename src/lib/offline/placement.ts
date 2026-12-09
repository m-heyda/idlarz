import { BUILDINGS_FLAG } from '@/config/buildings';
import { castleLevelOf, isInWard } from '@/lib/castleWard';
import { freeTiles } from '@/lib/spawnLimits';
import { chestSpots, pickChestSpot } from '@/lib/chests';
import { MONSTERS } from '@/config/combatConfig';
import { bandOf, castleDistance } from '@/lib/distance';
import { canSpawnOn, dangerBonus, rollSpawnLevel, spawnTiles } from '@/lib/monsters';
import type { PlayerProfile } from '@/lib/offline/fightTypes';
import { growthCap, pickWeighted, powerPush, spawnCells, spawnLevelCap, typeWeights } from '@/lib/offline/spawnWeights';
import {
	monsterTypeOf,
	rocksOf,
	siteKey,
	type ChestTicket,
	type MonsterKind,
	type MonsterTicket,
	type RockTicket,
	type TicketBank,
} from '@/lib/offline/tickets';
import { pickRockSpot, rockSpots } from '@/lib/rocks';
import type { Rng } from '@/lib/rng';
import { unpackBody, type SaveBody } from '@/lib/saveFormat';
import type { MonsterType, Tile } from '@/types/game';
import { createWorld, getTile, type Placed, type World } from '@/utils/world';

// Where the server puts its monsters and chests. The server mints a ticket from its clock; this finds the tile, from the land of the last accepted
// save and the spawn rules of the monster (config/combatConfig `MonsterDef.spawn`: biomes, distance from the castle). The browser only
// draws a monster where the ticket says. The map is a large row that is only read when it matters (see `needsLook`).

export { siteKey };

type LandEntry = { x: number; y: number; biome: Tile['biome']; level?: number; chest?: boolean; building?: string; bl?: number };

/** The owned tiles of a stored map (`land` and `extra` of a save, see saveFormat), or null when it cannot be read. */
export const worldFromPart = (part: { land: unknown; extra: unknown }): World | null => {
	const unpacked = unpackBody({ land: part.land, extra: part.extra } as SaveBody);
	if ('error' in unpacked) return null;
	const placed: Placed[] = (unpacked.raw.land as LandEntry[]).map(({ x, y, biome, level, chest, building, bl }) => ({
		x,
		y,
		tile: {
			biome,
			isOwned: true,
			...(level !== undefined ? { level } : {}),
			...(chest ? { hasChest: true } : {}),
			// a stored building (while the building system is on) keeps its tile occupied, so rocks are never placed on it or kept on it
			...(BUILDINGS_FLAG.enabled && building ? { building, ...(bl !== undefined ? { buildingLevel: bl } : {}) } : {}),
		},
	}));
	return createWorld(placed);
};

/** The monsters a ticket of this kind can turn into: every `MONSTERS` entry of the matching grade (normal monsters for a `normal` ticket, bosses for a `boss` one). */
const typesOf = (kind: MonsterKind): MonsterType[] =>
	(Object.keys(MONSTERS) as MonsterType[]).filter((type) => (MONSTERS[type].grade === 'boss') === (kind === 'boss'));

/** A ticket that is on the map (it has a tile and the level it appeared at). */
export const isPlaced = (ticket: MonsterTicket): boolean => ticket.x !== undefined && ticket.y !== undefined && ticket.spawnLevel !== undefined;

/** A chest that is on the map (it has a tile). */
export const isChestPlaced = (ticket: ChestTicket): boolean => ticket.x !== undefined && ticket.y !== undefined;

/** A rock that is on the map (it has a tile). */
export const isRockPlaced = (ticket: RockTicket): boolean => ticket.x !== undefined && ticket.y !== undefined;

/** Whether the map has to be looked at: the land changed since the last look, or a monster or chest is waiting for its tile and there may be room. */
export const needsLook = (bank: TicketBank, key: string): boolean => {
	if (bank.sitesKey !== key || !bank.sites) return true;
	const waiting = bank.monsters.some((ticket) => !isPlaced(ticket));
	if (waiting && bank.sites.monster > 0) return true;
	if (rocksOf(bank).some((rock) => !isRockPlaced(rock)) && (bank.sites.rock ?? 0) > rocksOf(bank).filter(isRockPlaced).length) return true;
	return bank.chests.some((chest) => !isChestPlaced(chest)) && bank.chests.length + bank.monsters.length < (bank.sites.chest ?? 0);
};

/**
 * Looks at the land: counts the tiles each kind may stand on, takes a monster or chest off a tile that stopped being valid (it is placed
 * again), and gives every waiting monster a tile and the level it appears at and every waiting chest a tile. Tickets with no tile left stay hidden until the land
 * grows. `rollFor('spawnpos', n)` picks the tile of monster ticket `n` and `rollFor('chestpos', n)` the one of chest `n` (the server seals
 * them with a secret; tests pass a seeded one). A chest leans toward the edge of the land and away from other chests (`pickChestSpot`).
 * With the player's profile (`hero`) a new monster's type is weighted by how beatable it is (spawnWeights.ts) and its level and growth are capped
 * near what the player can beat; without it every type is equally likely and nothing is capped. Bosses are treated the same way (IDL-222): among the boss types
 * that still have a free tile the pick is weighted by win chance and the boss's spawn level and growth are capped. A boss only has a free tile 8 or more tiles from the castle (`BOSS_MIN_DISTANCE`).
 *
 * @category Monsters/Spawning
 * @order 4
 */
export const placeTickets = (
	bank: TicketBank,
	world: World,
	key: string,
	rebirths: number,
	rollFor: (kind: string, n: number) => Rng,
	hero?: PlayerProfile,
): TicketBank => {
	const castleLevel = castleLevelOf(world);
	const noneTaken = new Set<string>();
	// how many tiles some monster of the kind may stand on (a tile several monsters could use counts once)
	const siteCount = (kind: MonsterKind) =>
		new Set(typesOf(kind).flatMap((type) => spawnTiles(type, world, noneTaken, rebirths).map((spot) => `${spot.x},${spot.y}`))).size;
	const sites = {
		monster: siteCount('normal'),
		boss: siteCount('boss'),
		chest: chestSpots(world, noneTaken, castleLevel).length,
		rock: rockSpots(world, noneTaken, castleLevel).length,
		// the land a monster or chest can stand on, counted from the real map (the cap of tickets, `ticketCap`)
		free: freeTiles(world, castleLevel),
	};

	const taken = new Set<string>();
	// a monster keeps its tile while the tile is still valid for it (and nobody else stands there)
	const settle = (ticket: MonsterTicket): MonsterTicket => {
		if (!isPlaced(ticket)) return ticket;
		const spot = `${ticket.x},${ticket.y}`;
		const tile = getTile(world, ticket.x!, ticket.y!);
		if (tile && !taken.has(spot) && canSpawnOn(monsterTypeOf(ticket), ticket.x!, ticket.y!, tile, castleLevel, rebirths)) {
			taken.add(spot);
			return ticket;
		}
		return { n: ticket.n, at: ticket.at, kind: ticket.kind, lucky: ticket.lucky };
	};
	// a chest keeps its tile while it can still stand there (the castle's ward or a monster would stop it)
	const settleChest = (ticket: ChestTicket): ChestTicket => {
		if (!isChestPlaced(ticket)) return ticket;
		const spot = `${ticket.x},${ticket.y}`;
		const tile = getTile(world, ticket.x!, ticket.y!);
		if (tile && tile.biome !== 'castle' && !taken.has(spot) && !isInWard(ticket.x!, ticket.y!, castleLevel)) {
			taken.add(spot);
			return ticket;
		}
		return { n: ticket.n, at: ticket.at };
	};
	const place = (ticket: MonsterTicket): MonsterTicket => {
		if (isPlaced(ticket)) return ticket;
		// the monster comes with the tile: among the types that still have a free tile (the seal picks when there is a choice)
		const open = typesOf(ticket.kind)
			.map((type) => ({ type, free: spawnTiles(type, world, taken, rebirths) }))
			.filter((entry) => entry.free.length > 0);
		if (open.length === 0) return ticket;
		const informed = !!hero;
		// a normal monster of an informed pick follows the band tables: the type is weighted by its free tiles band by band, then a band, then a tile in it (bosses and the uninformed pick keep the plain rules)
		const cells = informed && ticket.kind === 'normal' ? open.map((entry) => spawnCells(hero, entry.type, entry.free, castleLevel, rebirths)) : null;
		const weights = cells
			? cells.map((list) => list.reduce((sum, cell) => sum + cell.weight, 0))
			: informed && open.length > 1
				? typeWeights(
						hero,
						open.map((entry) => entry.type),
						castleLevel,
						rebirths,
					)
				: null;
		const roll = open.length === 1 ? 0 : rollFor('spawntype', ticket.n)();
		const index = weights ? pickWeighted(weights, roll) : Math.floor(roll * open.length) % open.length;
		const { type } = open[index];
		// one band's tiles of the type (the band roll is its own stream, so the tile roll below is the one it always was)
		const free = cells
			? (() => {
					const list = cells[index];
					return list[
						pickWeighted(
							list.map((cell) => cell.weight),
							list.length === 1 ? 0 : rollFor('spawnband', ticket.n)(),
						)
					].spots;
				})()
			: open[index].free;
		const spot = free[Math.floor(rollFor('spawnpos', ticket.n)() * free.length) % free.length];
		taken.add(`${spot.x},${spot.y}`);
		const cap = informed ? spawnLevelCap(hero, type, castleLevel, rebirths) : Infinity;
		// a player the whole window cannot challenge meets normal monsters a few levels higher (IDL-433); bosses keep their window
		const push =
			informed && ticket.kind === 'normal' && !Number.isFinite(cap)
				? powerPush(hero, type, castleLevel, rebirths, dangerBonus(castleDistance(spot)) + bandOf(castleDistance(spot)).dangerOffset)
				: 0;
		const spawnLevel = rollSpawnLevel(type, castleLevel, ticket.n, castleDistance(spot), Number.isFinite(cap) ? cap : undefined, rebirths, push);
		const grow = informed ? growthCap(hero, type, spawnLevel) : undefined;
		return { ...ticket, type, x: spot.x, y: spot.y, spawnLevel, ...(grow !== undefined ? { growCap: grow } : {}) };
	};

	// normal monsters settle and are placed first, the boss last (so the boss never takes a tile a normal monster could have used)
	const settledMonsters = bank.monsters.map(settle);
	// chests that stand stay where they are before anything new is placed, so a new monster never takes a chest's tile
	const settledChests = bank.chests.map(settleChest);
	// tickets are placed oldest first so the same land always gives the same map
	const order = settledMonsters.filter((ticket) => ticket.kind === 'normal').sort((a, b) => a.n - b.n);
	const placed = new Map(order.map((ticket) => [ticket.n, place(ticket)]));
	for (const boss of settledMonsters.filter((ticket) => ticket.kind === 'boss')) placed.set(boss.n, place(boss));
	const placedChests = new Map(
		[...settledChests]
			.sort((a, b) => a.n - b.n)
			.map((ticket): [number, ChestTicket] => {
				if (isChestPlaced(ticket)) return [ticket.n, ticket];
				const spot = pickChestSpot(world, taken, castleLevel, rollFor('chestpos', ticket.n));
				if (!spot) return [ticket.n, ticket];
				taken.add(`${spot.x},${spot.y}`);
				return [ticket.n, { ...ticket, x: spot.x, y: spot.y }];
			}),
	);
	// rocks come last: a rock never takes a tile a monster or a chest stands on, and the ones that stand keep their tile while it is still free
	const keptRocks = rocksOf(bank).map((rock): RockTicket => {
		if (!isRockPlaced(rock)) return rock;
		const spot = `${rock.x},${rock.y}`;
		const tile = getTile(world, rock.x!, rock.y!);
		if (tile && tile.biome !== 'castle' && tile.biome !== 'lake' && !tile.building && !taken.has(spot) && !isInWard(rock.x!, rock.y!, castleLevel)) {
			taken.add(spot);
			return rock;
		}
		const { x: _x, y: _y, ...rest } = rock;
		void _x;
		void _y;
		return rest;
	});
	const placedRocks = [...keptRocks]
		.sort((a, b) => a.n - b.n)
		.map((rock): [number, RockTicket] => {
			if (isRockPlaced(rock)) return [rock.n, rock];
			const spot = pickRockSpot(world, taken, castleLevel, rollFor('rockpos', rock.n));
			if (!spot) return [rock.n, rock];
			taken.add(`${spot.x},${spot.y}`);
			return [rock.n, { ...rock, x: spot.x, y: spot.y }];
		});
	const rockByN = new Map(placedRocks);
	return {
		...bank,
		monsters: settledMonsters.map((ticket) => placed.get(ticket.n)!),
		chests: settledChests.map((ticket) => placedChests.get(ticket.n)!),
		...(bank.rocks ? { rocks: keptRocks.map((rock) => rockByN.get(rock.n)!) } : {}),
		sites,
		sitesKey: key,
	};
};
