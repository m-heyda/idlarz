// What a hero of a given level meets on a castle level 1 map that owns all four biomes: the share of new spawns by the hero's chance to beat them,
// with the old uniform type pick ("before") next to the weighted one ("after", offline/spawnWeights.ts). Used by monster-ladder.ts (--hero=1,5,10).
import { STARTER_EQUIPMENT } from '../src/config/itemCatalog';
import { CASTLE_X, CASTLE_Y } from '../src/config/castle';
import { spentCharacter, simSetup } from '../src/lib/fightSim';
import { bandOf, castleDistance } from '../src/lib/distance';
import { DISTANCE_BANDS } from '../src/config/distanceBands';
import { levelAtAge } from '../src/lib/monsters';
import { placeTickets } from '../src/lib/offline/placement';
import { playerProfile } from '../src/lib/offline/profile';
import { sealedRng } from '../src/lib/offline/seal';
import { emptyBank } from '../src/lib/offline/tickets';
import { strengthOf, winChanceAt } from '../src/lib/offline/spawnWeights';
import { totalStatPoints } from '../src/utils/game/character';
import { createWorld, ownedEntries, type Placed } from '../src/utils/world';
import type { PlayerProfile } from '../src/lib/offline/fightTypes';
import type { BiomeType } from '../src/types/game';

const SAMPLES = 600;
const BIOMES: BiomeType[] = ['plains', 'forest', 'swamp', 'tundra'];
export const BUCKETS = [
	{ label: 'under 10 %', from: 0, to: 0.1 },
	{ label: '10-50 %', from: 0.1, to: 0.5 },
	{ label: '50-90 %', from: 0.5, to: 0.9 },
	{ label: '90 % and up', from: 0.9, to: 1.01 },
] as const;

/** A hero of this level in the starter kit with the points spent 60 % Strength, 40 % Vitality. */
export const heroProfile = (level: number): PlayerProfile => {
	const points = totalStatPoints(level);
	const strength = Math.round(points * 0.6);
	const { stored } = simSetup({
		equipment: STARTER_EQUIPMENT,
		character: spentCharacter({ strength, vitality: points - strength }),
		level,
		monsters: [],
		seed: 'mix',
	});
	return playerProfile(stored.core as Record<string, unknown>);
};

/** Castle level 1, the land 2-14 tiles out (monsters use 2-9, bosses 8 and more), a quarter of it in each of the four biomes. */
const mixWorld = () => {
	const placed: Placed[] = [{ x: CASTLE_X, y: CASTLE_Y, tile: { biome: 'castle', isOwned: true, level: 1 } }];
	for (let dx = -14; dx <= 14; dx++)
		for (let dy = -14; dy <= 14; dy++) {
			const x = CASTLE_X + dx;
			const y = CASTLE_Y + dy;
			if (castleDistance({ x, y }) < 2) continue;
			placed.push({ x, y, tile: { biome: BIOMES[(dx >= 0 ? 1 : 0) + (dy >= 0 ? 2 : 0)], isOwned: true } });
		}
	return createWorld(placed);
};

export interface Mix {
	/** share of spawns per bucket (at the level they appear at), and the share above 50 % */
	shares: number[];
	above50: number;
	/** the same once an unattended monster has grown as far as it may */
	grownAbove50: number;
}

const measure = (hero: PlayerProfile, world: ReturnType<typeof mixWorld>, weighted: boolean, boss = false): Mix => {
	const counts = BUCKETS.map(() => 0);
	let above = 0;
	let grownAbove = 0;
	for (let n = 1; n <= SAMPLES; n++) {
		const rollFor = (kind: string, k: number) => sealedRng('spawn-mix-secret-0123456789', 'mix', 1, kind, k);
		const ticket = { n, at: 0, kind: boss ? ('boss' as const) : ('normal' as const), lucky: false };
		const bank = { ...emptyBank(0), monsters: [ticket] };
		const placed = placeTickets(bank, world, 'k', 0, rollFor, weighted ? hero : undefined);
		const t = placed.monsters[0];
		const chance = winChanceAt(hero, t.type!, t.spawnLevel!);
		counts[BUCKETS.findIndex((b) => chance >= b.from && chance < b.to)]++;
		if (chance > 0.5) above++;
		const grown = levelAtAge(t.spawnLevel!, Number.MAX_SAFE_INTEGER, {}, t.growCap);
		if (winChanceAt(hero, t.type!, grown) > 0.5) grownAbove++;
	}
	return { shares: counts.map((c) => c / SAMPLES), above50: above / SAMPLES, grownAbove50: grownAbove / SAMPLES };
};

const pct = (x: number) => `${Math.round(x * 100)} %`;

/** The markdown lines of the table for these hero levels: normal monsters first, then bosses (8 or more tiles out, same weights and level cap). */
export const spawnMixLines = (heroLevels: number[]): string[] => {
	const world = mixWorld();
	const out: string[] = [];
	for (const boss of [false, true]) {
		if (boss) out.push('', 'Bosses (stand 8 or more tiles from the castle; the same weights and level cap as normal monsters):', '');
		out.push(
			'| Hero | Pick | ' + BUCKETS.map((b) => b.label).join(' | ') + ' | Win chance above 50 % | ...once grown fully |',
			'|---|---|' + BUCKETS.map(() => '---').join('|') + '|---|---|',
		);
		for (const level of heroLevels) {
			const hero = heroProfile(level);
			for (const [name, weighted] of [['uniform (before)', false] as const, ['weighted (now)', true] as const]) {
				const m = measure(hero, world, weighted, boss);
				out.push(`| level ${level} | ${name} | ${m.shares.map(pct).join(' | ')} | **${pct(m.above50)}** | ${pct(m.grownAbove50)} |`);
			}
		}
	}
	return out;
};

/** Castle level 1, land 2-30 tiles out in the same four biomes (the wilds start at 22), to see every distance band. */
const bandWorld = () => {
	const placed: Placed[] = [{ x: CASTLE_X, y: CASTLE_Y, tile: { biome: 'castle', isOwned: true, level: 1 } }];
	for (let dx = -30; dx <= 30; dx++)
		for (let dy = -30; dy <= 30; dy++) {
			const x = CASTLE_X + dx;
			const y = CASTLE_Y + dy;
			if (castleDistance({ x, y }) < 2) continue;
			placed.push({ x, y, tile: { biome: BIOMES[(dx >= 0 ? 1 : 0) + (dy >= 0 ? 2 : 0)], isOwned: true } });
		}
	return createWorld(placed);
};

export interface BandRow {
	band: string;
	/** share of the land in this band, and of the new spawns */
	land: number;
	spawns: number;
	/** share of the spawns in this band by strength class */
	weak: number;
	mid: number;
	strong: number;
	/** the hero's mean chance to beat a spawn of this band at the level it appears at (0 with no spawn) */
	winChance: number;
}

/** What a hero meets in each distance band: the shares of land and of spawns, the mix of strength classes and the mean win chance. Used by the table below and by tests/combat/spawnBands.test.ts. */
export const bandRows = (hero: PlayerProfile, samples = SAMPLES): BandRow[] => {
	const world = bandWorld();
	const rows = DISTANCE_BANDS.map((band) => ({ id: band.id, land: 0, spawns: 0, weak: 0, mid: 0, strong: 0, chance: 0 }));
	const at = (distance: number) => rows.find((row) => row.id === bandOf(distance).id)!;
	for (const { x, y } of ownedEntries(world)) if (castleDistance({ x, y }) >= 2) at(castleDistance({ x, y })).land++;
	const land = rows.reduce((sum, row) => sum + row.land, 0);
	const rollFor = (kind: string, k: number) => sealedRng('spawn-mix-secret-0123456789', 'mix', 1, kind, k);
	for (let n = 1; n <= samples; n++) {
		const bank = { ...emptyBank(0), monsters: [{ n, at: 0, kind: 'normal' as const, lucky: false }] };
		const t = placeTickets(bank, world, 'k', 0, rollFor, hero).monsters[0];
		const row = at(castleDistance({ x: t.x!, y: t.y! }));
		row.spawns++;
		row[strengthOf(t.type!)]++;
		row.chance += winChanceAt(hero, t.type!, t.spawnLevel!);
	}
	return rows.map((row) => ({
		band: row.id,
		land: row.land / land,
		spawns: row.spawns / samples,
		weak: row.spawns ? row.weak / row.spawns : 0,
		mid: row.spawns ? row.mid / row.spawns : 0,
		strong: row.spawns ? row.strong / row.spawns : 0,
		winChance: row.spawns ? row.chance / row.spawns : 0,
	}));
};

/** The markdown lines of the per-band table (IDL-404): the win chance should fall outward while the share of strong monsters rises. */
export const spawnBandLines = (heroLevels: number[]): string[] => {
	const out = [
		'',
		'## By distance band',
		'',
		'The same hero on castle level 1 land that reaches 30 tiles out (the wilds start at 22), in the four home biomes: where the new normal monsters stand (home 1-6, outskirts 7-12, frontier 13-21, wilds 22+ tiles), how the weak : mid : strong classes mix there (`DISTANCE_BANDS` `tierWeights`: home 3:2:1, outskirts 2:2:1, frontier 1:2:2, wilds 1:2:4, `offline/spawnWeights.ts`) and the mean chance of the hero to beat them at the level they appear at. The win chance falls outward and the weak share falls with it (this land holds no strong biome: those start with the rebirth biomes).',
		'',
		'| Hero | Band | Share of land | Share of spawns | Weak | Mid | Strong | Mean win chance |',
		'|---|---|---|---|---|---|---|---|',
	];
	for (const level of heroLevels)
		for (const row of bandRows(heroProfile(level)))
			out.push(
				`| level ${level} | ${row.band} | ${pct(row.land)} | ${pct(row.spawns)} | ${pct(row.weak)} | ${pct(row.mid)} | ${pct(row.strong)} | ${pct(row.winChance)} |`,
			);
	return out;
};
