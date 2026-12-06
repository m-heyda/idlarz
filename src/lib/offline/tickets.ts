import { COMBAT, FALLBACK_BOSS, FALLBACK_MONSTER, MONSTERS } from '@/config/combatConfig';
import { SPAWN_LIMIT } from '@/config/spawns';
import type { RockTier } from '@/config/rocks';
import { chestIntervalSec, goldenMonsterChance, spawnIntervalFactor } from '@/lib/luck';
import { rockCap, rockIntervalSec, rollRockTier } from '@/lib/rocks';
import type { Rng } from '@/lib/rng';
import type { MonsterType } from '@/types/game';
import { freeLand } from '@/lib/spawnLimits';

// The spawn bank. For a signed-in player the SERVER decides when a chest or a monster has appeared (from its own clock) and what is in
// it; the browser only places the picture on the map. A "ticket" is the server's record of one chest or monster that is waiting to be
// opened or killed: without a ticket a chest opens empty and a kill pays nothing, so forged chests and kills earn nothing.
//
// Everything here is pure and works in seconds, so the same maths runs for a few seconds of play and for eight hours away, and is
// unit-tested without a database.

/** Chests and monsters together that can wait at once in a first run, whatever the size of the map (keeps the stored row tiny). */
export const TICKET_CAP = 40;

/** More tickets that can wait per completed rebirth (owner 2026-11-27: more to do late in the game), and the most in all (the stored row stays small) */
export const TICKET_CAP_PER_REBIRTH = 10;
export const TICKET_CAP_MAX = 100;

/** The most tickets that can wait at once for a player with this many completed rebirths: 40, 10 more per rebirth, 100 at most. */
export const ticketCapMax = (rebirths = 0): number =>
	Math.min(TICKET_CAP_MAX, TICKET_CAP + TICKET_CAP_PER_REBIRTH * Math.max(0, Math.floor(Number.isFinite(rebirths) ? rebirths : 0)));

/** What `kind` of ticket: a chest, a normal monster or a boss (one at a time). Also the name that seals the ticket's random rolls. */
export type TicketKind = 'chest' | 'monster' | 'boss' | 'rock';

/** Which list of the monster a ticket stands for: a normal monster or the boss (fixed when the ticket is minted; the exact monster is chosen with its tile). */
export type MonsterKind = 'normal' | 'boss';

/** A waiting chest. Like a monster it has a number and (once the server found a tile for it, see placement.ts) a tile: the browser draws it there and opens it by naming that tile. */
export interface ChestTicket {
	n: number;
	/** When it appeared (epoch seconds, server clock) */
	at: number;
	x?: number;
	y?: number;
}

/**
 * A waiting rock (IDL-376). Its tier is rolled when it appears; `hits` are the clicks the server has let in, and `tokens` / `hitAt` are the click bucket (see `takeClicks`).
 * Like a chest it gets a tile from placement.ts and is hidden until then.
 */
export interface RockTicket {
	n: number;
	/** When it appeared (epoch seconds, server clock) */
	at: number;
	tier: RockTier;
	/** Clicks accepted so far */
	hits: number;
	tokens?: number;
	hitAt?: number;
	x?: number;
	y?: number;
}

export interface MonsterTicket {
	/** The ticket's number (unique for the run): the monster on the map carries it, a kill names it */
	n: number;
	/** When it appeared (epoch seconds, server clock): its age sets the level it has grown to */
	at: number;
	/** A normal monster or the boss */
	kind: MonsterKind;
	/** A golden monster (gold tint, bigger reward); decided here, never by the client */
	lucky: boolean;
	/** Where it stands and the level it appeared at: set by the server when it finds a tile (see placement.ts); a ticket without them is not on the map yet */
	x?: number;
	y?: number;
	spawnLevel?: number;
	/** Growth levels it may gain, when the player was weak enough at placement for the server to cap it (left out: the full growth limit) */
	growCap?: number;
	/** Which monster it is, chosen with the tile (placement.ts). Left out until it has a tile: see `monsterTypeOf` */
	type?: MonsterType;
}

/** The monster a ticket stands for: its own `type` when it has a valid one, else the plains monster or boss of its kind. */
export const monsterTypeOf = (ticket: Pick<MonsterTicket, 'type' | 'kind'>): MonsterType =>
	ticket.type && ticket.type in MONSTERS ? ticket.type : ticket.kind === 'boss' ? FALLBACK_BOSS : FALLBACK_MONSTER;

export interface TicketBank {
	/** Seconds the timers have run towards the next chest / monster / boss (they stop while the map is full) */
	chestAcc: number;
	monsterAcc: number;
	bossAcc: number;
	/** The server clock (epoch seconds) the timers were last brought up to */
	accAt: number;
	/** Waiting chests */
	chests: ChestTicket[];
	/** Waiting monsters of every kind (normal ones and at most one boss), placed or not */
	monsters: MonsterTicket[];
	/** The number of the next ticket, and how many normal monsters this run has had (the first one comes sooner) */
	nextN: number;
	monstersMinted: number;
	/** How many tiles a normal monster / the boss may stand on right now (from the last look at the map: `sitesKey` says which land that was). Monsters stop coming when they are all taken; unknown (never looked) means none come yet. `chest` counts the tiles a chest may stand on (absent in rows from before chests were placed here). `free` is the owned land a monster or chest can stand on, counted from the real map at that look (`freeLand` of the map's own counts; absent in rows from before: the cap then uses the save's estimate). */
	sites?: { monster: number; boss: number; chest?: number; rock?: number; free?: number };
	sitesKey?: string;
	/** Waiting rocks (absent in rows from before rocks) with their own timer; `rocksBroken` counts the ones broken this run (it seals each one's loot) */
	rocks?: RockTicket[];
	rockAcc?: number;
	/** The number of the next rock: rocks count apart from chests and monsters, so their numbers never depend on how often the server was asked (absent: 1) */
	nextRockN?: number;
	rocksBroken?: number;
}

/** What decides how many tickets there can be and how fast they come: the last accepted save's land and the player's Luck. */
export interface BankContext {
	luck: number;
	/** The class's chest speed in % (the Ranger's passive; absent = none) */
	chestSpeedPct?: number;
	tilesOwned: number;
	/** Owned lake tiles (from the save summary's `derived.lakesOwned`; 0 when absent): they cannot hold a monster or chest */
	lakesOwned: number;
	castleLevel: number;
	/** Completed rebirths (the boss comes faster from `COMBAT.spawn.bossFastFromRebirths`; absent = 0) */
	rebirths?: number;
	/** Percentage points more chance that a new monster is golden (the Paragon upgrade; absent = none) */
	goldenChancePts?: number;
}

export const emptyBank = (nowSec: number): TicketBank => ({
	chestAcc: 0,
	monsterAcc: 0,
	bossAcc: 0,
	accAt: nowSec,
	chests: [],
	monsters: [],
	nextN: 1,
	monstersMinted: 0,
});

/** The waiting rocks (an older row has none). */
export const rocksOf = (bank: Pick<TicketBank, 'rocks'>): RockTicket[] => bank.rocks ?? [];

/** The boss waiting in the bank, if any (there is at most one). */
export const bossOf = (bank: Pick<TicketBank, 'monsters'>): MonsterTicket | null => bank.monsters.find((ticket) => ticket.kind === 'boss') ?? null;

/** The waiting normal monsters. */
export const normalsOf = (bank: Pick<TicketBank, 'monsters'>): MonsterTicket[] => bank.monsters.filter((ticket) => ticket.kind === 'normal');

const ticketCount = (bank: TicketBank): number => bank.chests.length + bank.monsters.length;

/**
 * What the rules depend on: a different key means the land, the castle or the roster changed since the last look. The roster counts (`MONSTERS` size), so a bank counted before a new roster went live
 * (hills, coast, lake, the jungle) is looked at again at once instead of waiting for the next purchase, and no monster is missed on tiles that only just became eligible.
 */
export const siteKey = (summary: { tilesOwned: number; castleLevel: number; rebirths: number }): string =>
	`${summary.tilesOwned}:${summary.castleLevel}:${summary.rebirths}:r${Object.keys(MONSTERS).length}`;

/**
 * How many more tickets may wait: the same share of the free land as the client's own spawn limit (monsters and chests together), and never more than `ticketCapMax` per kind. The free land is counted from the real map at the last look
 * (`bank.sites.free`, IDL-135) while that look is of the land the save describes now (`siteKey`); until the next look (the land just changed) and for a row from before it was counted, it is `freeLand` estimated from the save's counts.
 *
 * The room for new tickets: monsters and chests together hold at most 30% of the free land, at least 2, at most 40 tickets in all in a first run, 10 more per completed rebirth, 100 at most ({@link ticketCapMax}).
 *
 * @category Monsters/Spawning
 * @order 5
 */
export const ticketCap = (ctx: BankContext, bank?: Pick<TicketBank, 'sites' | 'sitesKey'>): number => {
	const counted =
		bank?.sites?.free !== undefined && bank.sitesKey === siteKey({ tilesOwned: ctx.tilesOwned, castleLevel: ctx.castleLevel, rebirths: ctx.rebirths ?? 0 });
	const free = counted ? bank!.sites!.free! : freeLand(ctx.tilesOwned, 1, ctx.lakesOwned, ctx.castleLevel);
	return Math.min(ticketCapMax(ctx.rebirths), Math.max(SPAWN_LIMIT.minAllowed, Math.floor(free * SPAWN_LIMIT.maxFraction)));
};

const ticketRoom = (bank: TicketBank, ctx: BankContext): number => Math.max(0, ticketCap(ctx, bank) - ticketCount(bank));

/** Seconds between two monsters at this Luck (the base interval times the shared Luck factor). */
export const monsterIntervalSec = (luck: number): number => COMBAT.spawn.intervalSec * spawnIntervalFactor(luck);
/**
 * The seconds between two bosses after `rebirths` rebirths, before Luck: 1.5 h, 1 h from the third rebirth, and after rebirth 5 (`bossShrinkFrom`) a little sooner with every rebirth,
 * never below `bossMinIntervalSec` (30 min). Bosses fight at full power; the long game meets more of them (IDL-277). A bad count (NaN, negative) is rebirth 0.
 *
 * @category Monsters/Spawning
 * @order 9
 * @formula
 * interval(r) = bossIntervalSec (5400)                                               r < bossFastFromRebirths (3)
 * interval(r) = bossFastIntervalSec (3600)                                           3 <= r <= bossShrinkFrom (5)
 * interval(r) = max(bossMinIntervalSec, 3600 x bossShrinkPerRebirth^(r - 5))          after that (0.93: 50 min at 7, 42 min at 10, 30 min from 15)
 */
export const bossIntervalFor = (rebirths: number): number => {
	const s = COMBAT.spawn;
	const r = Number.isFinite(rebirths) ? Math.max(0, Math.floor(rebirths)) : 0;
	if (r < s.bossFastFromRebirths) return s.bossIntervalSec;
	if (r <= s.bossShrinkFrom) return s.bossFastIntervalSec;
	return Math.max(s.bossMinIntervalSec, s.bossFastIntervalSec * Math.pow(s.bossShrinkPerRebirth, r - s.bossShrinkFrom));
};

/** The seconds between two bosses at this Luck: {@link bossIntervalFor} shortened by Luck like every spawn timer (down to half). */
export const bossIntervalSec = (luck: number, rebirths = 0): number => bossIntervalFor(rebirths) * spawnIntervalFactor(luck);

const monsterThreshold = (bank: TicketBank, luck: number): number => (bank.monstersMinted === 0 ? COMBAT.spawn.firstSec : monsterIntervalSec(luck));

/** Monsters waiting (normal monsters and the boss), placed or not. */
const monsterCount = (bank: TicketBank): number => bank.monsters.length;

/** Whether another normal monster / the boss can come: the map has a tile for it that no waiting monster has taken. */
const monsterSiteFree = (bank: TicketBank): boolean => !!bank.sites && monsterCount(bank) < bank.sites.monster;
const bossSiteFree = (bank: TicketBank): boolean => !!bank.sites && monsterCount(bank) < bank.sites.boss;

export interface Minted {
	chests: ChestTicket[];
	monsters: MonsterTicket[];
	boss: MonsterTicket | null;
}

/**
 * Runs the timers for `dtSec` seconds and mints the tickets that come due, in the order they come (a chest every 12 minutes, a normal monster every 10,
 * the first after 2, a boss every 3 hours while none waits; Luck shortens every one of them, {@link spawnIntervalFactor}), as long as there is room.
 * With no room the chest and monster timers sit at 0, like the client's own timers. `rollFor(kind, n)` gives the random source of ticket
 * `n` (the server seals it with a secret; tests pass a seeded one) and decides whether a monster is golden.
 *
 * `realDtSec` is the real time the `dtSec` stand for: an absence is credited at a share of its length (the efficiency), but the
 * tickets are stamped across the whole real stretch so that they have the ages they would have had.
 *
 * Where and when monsters appear (server only).
 *
 * - **Timers** (`COMBAT.spawn`): the first normal monster 120 s after the run starts, then one per 600 s; one boss at a time, 10,800 s after the last one left (or after the start). The timers pause when the map has no room or no free tile for it.
 * - **Room**: monsters and chests together hold at most 30% of the free tiles, at least 2, at most 40 tickets in a first run, 10 more per rebirth up to 100 ({@link ticketCap}, `SPAWN_LIMIT`, `ticketCapMax`).
 * - **Golden (lucky) monsters**: chance `min(10%, 2% + 0.05% x Luck)` per new normal monster; a kill pays x3 gold, XP and hide and adds one guaranteed gear roll (`LUCK.goldenMonster`). Bosses are never golden.
 *
 * @category Monsters/Spawning
 * @order 1
 */
export const advanceBank = (
	bank: TicketBank,
	dtSec: number,
	ctx: BankContext,
	rollFor: (kind: TicketKind, n: number) => Rng,
	options: { realDtSec?: number } = {},
): { bank: TicketBank; minted: Minted } => {
	const next: TicketBank = { ...bank, chests: [...bank.chests], monsters: [...bank.monsters] };
	const minted: Minted = { chests: [], monsters: [], boss: null };
	const dt = Number.isFinite(dtSec) ? Math.max(0, dtSec) : 0;
	const scale = dt > 0 ? (options.realDtSec ?? dt) / dt : 1;
	const start = bank.accAt;
	const chestEvery = chestIntervalSec(ctx.luck, ctx.chestSpeedPct);
	let used = 0;

	// every pass either mints a ticket (room shrinks) or uses up the time, so this ends
	for (let guard = 0; guard < 1000 && used < dt; guard++) {
		const monstersAllowed = monsterSiteFree(next);
		const bossAllowed = !bossOf(next) && bossSiteFree(next);
		if (ticketRoom(next, ctx) <= 0) {
			next.chestAcc = 0;
			next.monsterAcc = 0;
			break;
		}
		const chestLeft = Math.max(0, chestEvery - next.chestAcc);
		const monsterLeft = monstersAllowed ? Math.max(0, monsterThreshold(next, ctx.luck) - next.monsterAcc) : Infinity;
		const bossLeft = bossAllowed ? Math.max(0, bossIntervalSec(ctx.luck, ctx.rebirths) - next.bossAcc) : Infinity;
		const step = Math.min(chestLeft, monsterLeft, bossLeft, dt - used);
		next.chestAcc += step;
		if (monstersAllowed) next.monsterAcc += step;
		else next.monsterAcc = 0; // no free tile: the monster timer waits at 0, like with no room
		if (bossAllowed) next.bossAcc += step;
		used += step;
		const at = start + used * scale;

		if (next.chestAcc >= chestEvery - 1e-9 && ticketRoom(next, ctx) > 0) {
			next.chestAcc = 0;
			const chest = { n: next.nextN++, at };
			next.chests.push(chest);
			minted.chests.push(chest);
		}
		if (monstersAllowed && next.monsterAcc >= monsterThreshold(next, ctx.luck) - 1e-9 && ticketRoom(next, ctx) > 0) {
			const n = next.nextN++;
			const lucky = rollFor('monster', n)() < goldenMonsterChance(ctx.luck) + (ctx.goldenChancePts ?? 0) / 100;
			const ticket: MonsterTicket = { n, at, kind: 'normal', lucky };
			next.monsterAcc = 0;
			next.monstersMinted++;
			next.monsters.push(ticket);
			minted.monsters.push(ticket);
		}
		if (bossAllowed && !bossOf(next) && bossSiteFree(next) && next.bossAcc >= bossIntervalSec(ctx.luck, ctx.rebirths) - 1e-9 && ticketRoom(next, ctx) > 0) {
			const ticket: MonsterTicket = { n: next.nextN++, at, kind: 'boss', lucky: false };
			next.bossAcc = 0;
			next.monsters.push(ticket);
			minted.boss = ticket;
		}
	}
	next.accAt = start + dt * scale;
	// rocks run on their own timer and room (they are not counted in `ticketCap`)
	return { bank: { ...advanceRocks({ ...next, accAt: start }, dt, ctx, rollFor, options), accAt: next.accAt }, minted };
};

/**
 * Brings the rock timer forward `dtSec` seconds and mints the rocks that come due, as long as there is room (`rockCap`, and a free tile once the map has been looked at). It has its own timer and its own room, apart from the chest and monster ones. `rollFor('rock', n)` seals the tier of rock `n`.
 * The tickets are stamped across the real stretch `realDtSec` like the others.
 */
export const advanceRocks = (
	bank: TicketBank,
	dtSec: number,
	ctx: BankContext,
	rollFor: (kind: TicketKind, n: number) => Rng,
	options: { realDtSec?: number } = {},
): TicketBank => {
	const dt = Number.isFinite(dtSec) ? Math.max(0, dtSec) : 0;
	const scale = dt > 0 ? (options.realDtSec ?? dt) / dt : 1;
	const rocks = [...rocksOf(bank)];
	let nextRockN = bank.nextRockN ?? 1;
	let acc = bank.rockAcc ?? 0;
	const every = rockIntervalSec(ctx.luck);
	const cap = rockCap(ctx.tilesOwned);
	const room = () => rocks.length < cap && (bank.sites?.rock === undefined || rocks.length < bank.sites.rock);
	let t = 0;
	for (let guard = 0; guard < 500 && t < dt; guard++) {
		if (!room()) {
			acc = 0;
			break;
		}
		if (acc + (dt - t) < every - 1e-9) {
			acc += dt - t;
			t = dt;
			break;
		}
		t += Math.max(0, every - acc);
		acc = 0;
		const n = nextRockN++;
		rocks.push({ n, at: bank.accAt + t * scale, tier: rollRockTier(ctx.luck, rollFor('rock', n)), hits: 0 });
	}
	return { ...bank, rocks, rockAcc: acc, nextRockN };
};

/** The rock standing on this tile, or null: a click on a tile with no real rock does nothing. */
export const rockAt = (bank: TicketBank, x: number, y: number): RockTicket | null => rocksOf(bank).find((rock) => rock.x === x && rock.y === y) ?? null;

/** Takes the chest standing on this tile. Null when there is none: a click on a tile without a real chest opens nothing. */
export const takeChestAt = (bank: TicketBank, x: number, y: number): { bank: TicketBank; ticket: ChestTicket } | null => {
	const ticket = bank.chests.find((chest) => chest.x === x && chest.y === y);
	if (!ticket) return null;
	return { bank: { ...bank, chests: bank.chests.filter((chest) => chest.n !== ticket.n) }, ticket };
};

/** Takes the monster ticket numbered `n` (a kill or a dismissal). Null when there is none. */
export const takeMonster = (bank: TicketBank, n: number): { bank: TicketBank; ticket: MonsterTicket; kind: MonsterKind } | null => {
	const ticket = bank.monsters.find((monster) => monster.n === n);
	if (!ticket) return null;
	const rest = bank.monsters.filter((monster) => monster.n !== n);
	return { bank: { ...bank, monsters: rest, ...(ticket.kind === 'boss' ? { bossAcc: 0 } : {}) }, ticket, kind: ticket.kind };
};

/** Seconds until the next rock is due, as a list that is empty when the map holds all the rocks it may. */
const rockLeft = (bank: TicketBank, ctx: BankContext): number[] =>
	rocksOf(bank).length < rockCap(ctx.tilesOwned) && (bank.sites?.rock === undefined || rocksOf(bank).length < bank.sites.rock)
		? [Math.max(0, rockIntervalSec(ctx.luck) - (bank.rockAcc ?? 0))]
		: [];

/** Seconds until the next ticket of any kind is due, or null when the map is full (nothing is coming until something is opened or killed). */
export const secondsToNext = (bank: TicketBank, ctx: BankContext): number | null => {
	if (ticketRoom(bank, ctx) <= 0) return rockLeft(bank, ctx)[0] ?? null;
	const left = [Math.max(0, chestIntervalSec(ctx.luck, ctx.chestSpeedPct) - bank.chestAcc)];
	if (monsterSiteFree(bank)) left.push(Math.max(0, monsterThreshold(bank, ctx.luck) - bank.monsterAcc));
	if (!bossOf(bank) && bossSiteFree(bank)) left.push(Math.max(0, bossIntervalSec(ctx.luck, ctx.rebirths) - bank.bossAcc));
	return Math.min(...left, ...rockLeft(bank, ctx));
};

/**
 * Reads a bank as stored in `player_ledger.bank`. Rows written before the new chapter kept normal monsters in a `rats` list and the boss in a
 * `king` slot (with `ratAcc`, `kingAcc`, `ratsMinted` and `sites.rat` / `sites.king`); they are turned into the single `monsters` list here, so this
 * can be deployed before the reset and no in-flight monster is lost. TEMPORARY: delete this reader after the new chapter reset (IDL-253) has run and no old row is left.
 */
export const upgradeStoredBank = (raw: unknown, nowSec = 0): TicketBank => {
	const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
	const base = emptyBank(nowSec);
	if (!('rats' in row) && !('king' in row) && !('ratAcc' in row) && !('ratsMinted' in row)) return { ...base, ...(row as Partial<TicketBank>) };
	const { rats, king, ratAcc, kingAcc, ratsMinted, sites, ...rest } = row as Record<string, unknown> & {
		sites?: { rat?: number; king?: number; chest?: number };
	};
	const old = Array.isArray(rats) ? (rats as MonsterTicket[]) : [];
	const monsters: MonsterTicket[] = [
		...old.map((ticket) => ({ ...ticket, kind: 'normal' as const })),
		...(king && typeof king === 'object' ? [{ ...(king as MonsterTicket), kind: 'boss' as const }] : []),
	];
	return {
		...base,
		...(rest as Partial<TicketBank>),
		monsters,
		monsterAcc: typeof ratAcc === 'number' ? ratAcc : 0,
		bossAcc: typeof kingAcc === 'number' ? kingAcc : 0,
		monstersMinted: typeof ratsMinted === 'number' ? ratsMinted : monsters.length > 0 ? 1 : 0,
		...(sites ? { sites: { monster: sites.rat ?? 0, boss: sites.king ?? 0, ...(sites.chest !== undefined ? { chest: sites.chest } : {}) } } : {}),
	};
};
