// SERVER ONLY. The lifetime counters of a player (`player_ledger.stats`): kills per monster type, chests opened, tiles bought and the income earned while playing.
// They feed achievements (IDL-73), the glossary and mastery (R6) and rankings; nothing shows them yet. Every number is counted by the server from its own events or from accepted
// saves (never from a figure the client claims), and the record stays small: one map of kill counts and a few numbers.

import { emptyProgress, isEmptyProgress, type TutorialProgress } from '@/lib/tutorial/engine';
import { readProgress } from '@/lib/tutorial/progress';
import { skillPieceTier } from '@/catalog/skillMaterials';
import { emptySkillbook, isEmptySkillbook, readSkillbook, skillbookToJson, type Skillbook } from '@/lib/offline/skillbook';
import type { Drop, ItemInstance } from '@/types/game';

/** Lifetime counters. Stored as one jsonb value; a player who has counted nothing yet has `null` in the column and reads as {@link emptyStats}. */
export interface LifetimeStats {
	/** Kills per monster type id (bosses and golden monsters included) */
	kills: Record<string, number>;
	/** Monster type id -> epoch ms of the first fight with it (the discovery: a type not in here shows as a "?" silhouette). Additive: a row without it reads as nothing discovered. */
	seen: Record<string, number>;
	/** Golden (lucky) monster kills, and boss kills, on top of the per-type counts */
	golden: number;
	bosses: number;
	/** Chests opened */
	chests: number;
	/** Tiles bought, counted as the increase of the owned tiles between accepted saves of the same run (a rebirth's fresh land does not count as bought) */
	tiles: number;
	/** Resources earned by income while playing: the rates of the previous accepted save times the verified online seconds. Offline pay, chests and kills are the server's own payouts (`granted`), not counted here. */
	income: Record<string, number>;
	/** Where the last count stopped: wall clock (epoch ms), the save's play seconds and owned tiles. 0 = never counted (the next accepted save only sets them). */
	at: number;
	playAt: number;
	tilesAt: number;
	/** The guided tutorial: steps done (their bundles paid), lessons seen, skipped. Additive: a row without it reads as nothing done. */
	tutorial: TutorialProgress;
	/** Achievement ids already paid (their gems are in the ledger). The server's record of "paid once"; `player_achievements` mirrors it. Additive: a row without it reads as none earned. */
	achievements: string[];
	/**
	 * Achievement ids whose rewards the player has claimed (the gems are in the ledger from the claim on). `null` = a row from before claiming existed: everything earned then was paid at once, so the first settle after the deploy
	 * turns it into a copy of `achievements` (nothing is paid twice). Additive: a row without it reads as null.
	 */
	claimed: string[] | null;
	/** When each achievement was earned and claimed (epoch ms), for the Achievements window; absent for the ones earned before this was kept */
	earnedAt: Record<string, number>;
	claimedAt: Record<string, number>;
	/** Deed point milestones the player has claimed (`catalog/deedMilestones.ts` ids). Additive: absent reads as none. */
	milestonesClaimed: string[];
	/** The deed points of the claimed tiers, mirrored here for the Rankings SQL (it has no copy of the catalog). The server writes it at every claim and in the settle; the window and the report derive the number from `claimed`. Additive: absent reads as 0. */
	deedPoints: number;
	/** The manual achievements (the testers) held in `player_achievements` have been merged into `achievements` once */
	manualSynced: boolean;
	/** The most gold the player held at an accepted save (Hoarder). Additive: absent reads as 0. */
	goldPeak: number;
	/** Resource units sold to the merchant and the gold they paid (Market Day); counted by the server's trade step ({@link recordSale}). Additive. */
	unitsSold: number;
	goldFromSales: number;
	/** Crafts delivered, instant or claimed (Apprentice Smith). Additive. */
	crafted: number;
	/** Gear the player crafted, by rarity id (the Crafting deeds). Counted by the server when a craft is delivered. Additive: absent reads as none. */
	craftedRare: Record<string, number>;
	/** Fights won without taking a single hit (Untouched). Additive. */
	flawless: number;
	/** Respecs bought (attribute points taken back). Additive. */
	respecs: number;
	/** Per monster type id: times the monster beat the player, and the fastest win in ms (the Bestiary). Additive: absent reads as none. */
	deaths: Record<string, number>;
	bestMs: Record<string, number>;
	/** Bestiary mastery: per monster type id, how many mastery tiers the player has claimed (tiers are claimed in order, so a count is the whole record). Additive: absent reads as none. */
	masteryClaimed: Record<string, number>;
	/** Bestiary biome goals (IDL-336): per biome, how many collection tiers the player has claimed (every monster of the biome, its boss included, at tier N). Additive: absent reads as none. */
	biomeClaimed: Record<string, number>;
	/**
	 * Merchant trades the server has made since the last accepted save (IDL-319): units sold per resource and the gold spent on buying. The server judges the next trade against the last save plus these, so a stock cannot be sold twice;
	 * an accepted save that accounts for them drops them (`settleTrades`, trade.ts). Additive: absent reads as none.
	 */
	tradeSince: TradeSince;
	/** Rocks the server has seen broken (mining), in all and per tier (`common` ... `epic`), and the Ember Coal they gave. Additive: absent reads as 0. */
	rocks: number;
	rocksByTier: Record<string, number>;
	emberCoal: number;
	/** One-off events the server recorded for the secret deeds (`curiosity` ids from a short allowlist, `lib/offline/curiosity.ts`). Additive: absent reads as none. */
	curiosity: string[];
	/** The merchant's shelf the server holds (IDL-121): its offers, rolled here and priced here. Additive: absent reads as no shelf yet. */
	shelf: ShelfRecord | null;
	/** Legendary pieces a kill or a chest has given this account (IDL-402): 0 means the first one is still guaranteed (`LEGENDARY_FIRST`). A New Game starts it again. Additive: absent reads as 0. */
	legendaries: number;
	/** Skill pieces boss kills have dropped (every tier) and cores (tier 2 and up) the player crafted: the Fragment Hunter and Core Smith deeds (IDL-424). Additive: absent reads as 0. */
	skillFragments: number;
	skillCores: number;
	/** What the account knows about its skills (IDL-415): XP, breakthrough stages, unlocks, the loadout and Auto per slot. Lives in the lifetime stats so it survives a rebirth. Additive: absent reads as the old game (Heal and Stun, level 1). */
	skillbook: Skillbook;
	/** The Merchant's Gambling table (IDL-205): the roll counter that seeds each sealed roll, the clocks and what was staked and paid. Additive: absent reads as never played. */
	gamble: GambleRecord | null;
}

/**
 * What the server keeps of a player's gambling (IDL-205). The clocks are **server seconds**. `rolls` is a lifetime counter (a rebirth keeps it) that seeds each roll (`sealedRng`, kind `gamble`), so a roll is never repeated or predicted;
 * `staked` and `paid` are lifetime gold totals (the stake is recorded as spent and the payout as granted, so the gold check of the next save allows exactly that).
 */
export interface GambleRecord {
	rolls: number;
	/** Server time (s) of the last roll */
	lastAt: number;
	/** The server day (UTC) `today` counts, and the rolls on it */
	day: number;
	today: number;
	staked: number;
	paid: number;
	jackpots: number;
	/** Results and prizes counted for the deeds: each face (`bust` ... `jackpot`), `resource` (three of a resource paid in it) and `chest` (a Royal chest from a max-bet Jackpot). Additive: absent reads as none. */
	tally?: Record<string, number>;
	/** The last roll, for the table to show after a reload: the stake, the face it landed on and what it paid */
	last?: { stake: number; outcome: string; payout: number; at: number };
}

export const emptyGamble = (): GambleRecord => ({ rolls: 0, lastAt: 0, day: 0, today: 0, staked: 0, paid: 0, jackpots: 0 });

/**
 * The merchant's goods shelf as the server keeps it (IDL-121). The clocks are **server seconds**, so the browser cannot move them by lying about its play time. `rolls` is a lifetime counter (a rebirth keeps it) that
 * seeds each roll (`sealedRng`, kind `merchant`), so a roll is never repeated or predicted.
 */
export interface ShelfRecord {
	/** Server time (s) the current offers were rolled (0: no shelf yet) */
	at: number;
	/** Shelves rolled, lifetime: the ordinal of the next sealed roll is `rolls + 1` */
	rolls: number;
	/** Paid refreshes counted towards the price (see `paidRefreshesNow`) */
	paid: number;
	/** The free-refresh window, the 30 s cooldown and the 24 h price run, in server seconds */
	refresh: { windowAt: number; freeUsed: number; lastAt: number; paidAt: number };
	offers: ItemInstance[];
}

export const emptyShelf = (): ShelfRecord => ({ at: 0, rolls: 0, paid: 0, refresh: { windowAt: 0, freeUsed: 0, lastAt: 0, paidAt: 0 }, offers: [] });

/** What the server traded with the merchant since the last accepted save. */
export interface TradeSince {
	sold: Record<string, number>;
	boughtGold: number;
	/** Merchant upgrade levels the server priced since the last accepted save (IDL-121): per upgrade id, the level reached. A save that holds that level releases the entry. Additive: absent reads as none. */
	upgrades?: Record<string, number>;
	/** Server time (s) the record started holding something: a record that no save has accounted for within `TRADE_RECORD_MAX_AGE_SEC` is dropped (`settleTrades`). Additive: absent reads as "start at the next settle". */
	since?: number;
}

export const emptyTrade = (): TradeSince => ({ sold: {}, boughtGold: 0 });

export const isEmptyTrade = (t: TradeSince): boolean => t.boughtGold === 0 && Object.keys(t.sold).length === 0 && Object.keys(t.upgrades ?? {}).length === 0;

/** Counters are written to the ledger at most this often by the save path (kills and chests are written with their own request, which writes the ledger anyway). */
export const STATS_EVERY_MS = 10 * 60_000;

export const emptyStats = (): LifetimeStats => ({
	kills: {},
	seen: {},
	golden: 0,
	bosses: 0,
	chests: 0,
	tiles: 0,
	income: {},
	at: 0,
	playAt: 0,
	tilesAt: 0,
	tutorial: emptyProgress(),
	achievements: [],
	claimed: null,
	earnedAt: {},
	claimedAt: {},
	milestonesClaimed: [],
	deedPoints: 0,
	manualSynced: false,
	goldPeak: 0,
	unitsSold: 0,
	goldFromSales: 0,
	crafted: 0,
	craftedRare: {},
	flawless: 0,
	respecs: 0,
	deaths: {},
	bestMs: {},
	masteryClaimed: {},
	biomeClaimed: {},
	tradeSince: emptyTrade(),
	rocks: 0,
	rocksByTier: {},
	emberCoal: 0,
	curiosity: [],
	shelf: null,
	legendaries: 0,
	skillFragments: 0,
	skillCores: 0,
	skillbook: emptySkillbook(),
	gamble: null,
});

const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
const counts = (value: unknown): Record<string, number> => {
	const out: Record<string, number> = {};
	if (value && typeof value === 'object' && !Array.isArray(value))
		for (const [key, amount] of Object.entries(value)) if (num(amount) > 0) out[key] = num(amount);
	return out;
};

const tradeOf = (value: unknown): TradeSince => {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyTrade();
	const t = value as Record<string, unknown>;
	const since = num(t.since);
	const upgrades = counts(t.upgrades);
	return { sold: counts(t.sold), boughtGold: num(t.boughtGold), ...(Object.keys(upgrades).length > 0 ? { upgrades } : {}), ...(since > 0 ? { since } : {}) };
};

const ids = (value: unknown): string[] =>
	Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 40))] : [];

const shelfOf = (value: unknown): ShelfRecord | null => {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
	const r = value as Record<string, unknown>;
	const f = r.refresh && typeof r.refresh === 'object' ? (r.refresh as Record<string, unknown>) : {};
	const offers = Array.isArray(r.offers) ? r.offers.filter((o): o is ItemInstance => !!o && typeof o === 'object' && !Array.isArray(o)).slice(0, 50) : [];
	return {
		at: num(r.at),
		rolls: Math.floor(num(r.rolls)),
		paid: Math.floor(num(r.paid)),
		refresh: { windowAt: num(f.windowAt), freeUsed: Math.floor(num(f.freeUsed)), lastAt: num(f.lastAt), paidAt: num(f.paidAt) },
		offers,
	};
};

const gambleOf = (value: unknown): GambleRecord | null => {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
	const r = value as Record<string, unknown>;
	const l = r.last && typeof r.last === 'object' && !Array.isArray(r.last) ? (r.last as Record<string, unknown>) : null;
	return {
		rolls: Math.floor(num(r.rolls)),
		lastAt: num(r.lastAt),
		day: Math.floor(num(r.day)),
		today: Math.floor(num(r.today)),
		staked: num(r.staked),
		paid: num(r.paid),
		jackpots: Math.floor(num(r.jackpots)),
		...(Object.keys(counts(r.tally)).length > 0 ? { tally: counts(r.tally) } : {}),
		...(l && typeof l.outcome === 'string' ? { last: { stake: num(l.stake), outcome: l.outcome.slice(0, 20), payout: num(l.payout), at: num(l.at) } } : {}),
	};
};

/** Reads the stored column back: a missing column, null or anything malformed reads as zeros. */
export const readStats = (raw: unknown): LifetimeStats => {
	if (!raw || typeof raw !== 'object') return emptyStats();
	const r = raw as Record<string, unknown>;
	return {
		kills: counts(r.kills),
		seen: counts(r.seen),
		golden: Math.floor(num(r.golden)),
		bosses: Math.floor(num(r.bosses)),
		chests: Math.floor(num(r.chests)),
		tiles: Math.floor(num(r.tiles)),
		income: counts(r.income),
		at: num(r.at),
		playAt: num(r.playAt),
		tilesAt: Math.floor(num(r.tilesAt)),
		tutorial: readProgress(r.tutorial),
		achievements: ids(r.achievements),
		claimed: Array.isArray(r.claimed) ? ids(r.claimed) : null,
		earnedAt: counts(r.earnedAt),
		claimedAt: counts(r.claimedAt),
		milestonesClaimed: ids(r.milestonesClaimed),
		deedPoints: Math.floor(num(r.deedPoints)),
		manualSynced: r.manualSynced === true,
		goldPeak: num(r.goldPeak),
		unitsSold: Math.floor(num(r.unitsSold)),
		goldFromSales: num(r.goldFromSales),
		crafted: Math.floor(num(r.crafted)),
		craftedRare: counts(r.craftedRare),
		flawless: Math.floor(num(r.flawless)),
		respecs: Math.floor(num(r.respecs)),
		deaths: counts(r.deaths),
		bestMs: counts(r.bestMs),
		masteryClaimed: counts(r.masteryClaimed),
		biomeClaimed: counts(r.biomeClaimed),
		tradeSince: tradeOf(r.tradeSince),
		rocks: Math.floor(num(r.rocks)),
		rocksByTier: counts(r.rocksByTier),
		emberCoal: Math.floor(num(r.emberCoal)),
		curiosity: ids(r.curiosity),
		shelf: shelfOf(r.shelf),
		legendaries: Math.floor(num(r.legendaries)),
		skillFragments: Math.floor(num(r.skillFragments)),
		skillCores: Math.floor(num(r.skillCores)),
		skillbook: readSkillbook(r.skillbook),
		gamble: gambleOf(r.gamble),
	};
};

/** The stored form: the claim fields are left out while they hold nothing (a row from before claiming existed stays byte-for-byte what it was; `claimed: null` means "not initialised", which is the same as absent). */
export const statsToJson = (s: LifetimeStats): Record<string, unknown> => {
	const {
		claimed,
		earnedAt,
		claimedAt,
		milestonesClaimed,
		deedPoints,
		manualSynced,
		goldPeak,
		unitsSold,
		goldFromSales,
		crafted,
		craftedRare,
		flawless,
		respecs,
		deaths,
		bestMs,
		masteryClaimed,
		biomeClaimed,
		tradeSince,
		rocks,
		rocksByTier,
		emberCoal,
		curiosity,
		shelf,
		legendaries,
		skillFragments,
		skillCores,
		skillbook,
		gamble,
		...rest
	} = s;
	return {
		...rest,
		...(claimed !== null ? { claimed } : {}),
		...(Object.keys(earnedAt).length > 0 ? { earnedAt } : {}),
		...(Object.keys(claimedAt).length > 0 ? { claimedAt } : {}),
		...(milestonesClaimed.length > 0 ? { milestonesClaimed } : {}),
		...(deedPoints > 0 ? { deedPoints } : {}),
		...(manualSynced ? { manualSynced } : {}),
		// the deeds counters (IDL-307) are left out while they hold nothing, so a row from before stays byte-for-byte what it was
		...(goldPeak > 0 ? { goldPeak } : {}),
		...(unitsSold > 0 ? { unitsSold } : {}),
		...(goldFromSales > 0 ? { goldFromSales } : {}),
		...(crafted > 0 ? { crafted } : {}),
		...(Object.keys(craftedRare).length > 0 ? { craftedRare } : {}),
		...(flawless > 0 ? { flawless } : {}),
		...(respecs > 0 ? { respecs } : {}),
		...(Object.keys(deaths).length > 0 ? { deaths } : {}),
		...(Object.keys(bestMs).length > 0 ? { bestMs } : {}),
		...(Object.keys(masteryClaimed).length > 0 ? { masteryClaimed } : {}),
		...(Object.keys(biomeClaimed).length > 0 ? { biomeClaimed } : {}),
		...(!isEmptyTrade(tradeSince) ? { tradeSince } : {}),
		...(rocks > 0 ? { rocks } : {}),
		...(Object.keys(rocksByTier).length > 0 ? { rocksByTier } : {}),
		...(emberCoal > 0 ? { emberCoal } : {}),
		...(curiosity.length > 0 ? { curiosity } : {}),
		...(shelf ? { shelf } : {}),
		...(legendaries > 0 ? { legendaries } : {}),
		...(skillFragments > 0 ? { skillFragments } : {}),
		...(skillCores > 0 ? { skillCores } : {}),
		...(isEmptySkillbook(skillbook) ? {} : { skillbook: skillbookToJson(skillbook) }),
		...(gamble ? { gamble } : {}),
	};
};

/** True when nothing was ever counted (stored as null, so most rows keep the column empty). */
export const isEmptyStats = (s: LifetimeStats): boolean =>
	s.at === 0 &&
	s.golden === 0 &&
	s.bosses === 0 &&
	s.chests === 0 &&
	s.tiles === 0 &&
	Object.keys(s.kills).length === 0 &&
	Object.keys(s.seen).length === 0 &&
	Object.keys(s.income).length === 0 &&
	isEmptyProgress(s.tutorial) &&
	s.achievements.length === 0 &&
	!s.manualSynced &&
	s.milestonesClaimed.length === 0 &&
	s.deedPoints === 0 &&
	(s.claimed === null || s.claimed.length === 0) &&
	Object.keys(s.earnedAt).length === 0 &&
	s.goldPeak === 0 &&
	s.unitsSold === 0 &&
	s.goldFromSales === 0 &&
	s.crafted === 0 &&
	Object.keys(s.craftedRare).length === 0 &&
	s.flawless === 0 &&
	s.respecs === 0 &&
	Object.keys(s.deaths).length === 0 &&
	Object.keys(s.bestMs).length === 0 &&
	Object.keys(s.masteryClaimed).length === 0 &&
	Object.keys(s.biomeClaimed).length === 0 &&
	isEmptyTrade(s.tradeSince) &&
	s.rocks === 0 &&
	Object.keys(s.rocksByTier).length === 0 &&
	s.emberCoal === 0 &&
	s.curiosity.length === 0 &&
	s.shelf === null &&
	s.legendaries === 0 &&
	s.skillFragments === 0 &&
	s.skillCores === 0 &&
	isEmptySkillbook(s.skillbook) &&
	s.gamble === null;

/**
 * A kill of monster `type`: counted once, when the server pays it. `ms` (how long the fight lasted) keeps the fastest win per type for the Bestiary, and `flawless` (the hero took no hit) counts
 * towards Untouched.
 */
export const recordKill = (stats: LifetimeStats, kill: { type: string; lucky: boolean; boss: boolean; ms?: number; flawless?: boolean }): LifetimeStats => {
	const ms = kill.ms !== undefined && Number.isFinite(kill.ms) ? Math.max(1, Math.round(kill.ms)) : 0;
	const best = stats.bestMs[kill.type];
	return {
		...stats,
		kills: { ...stats.kills, [kill.type]: (stats.kills[kill.type] ?? 0) + 1 },
		golden: stats.golden + (kill.lucky ? 1 : 0),
		bosses: stats.bosses + (kill.boss ? 1 : 0),
		flawless: stats.flawless + (kill.flawless ? 1 : 0),
		bestMs: ms > 0 && (best === undefined || ms < best) ? { ...stats.bestMs, [kill.type]: ms } : stats.bestMs,
	};
};

/** How many of these drops are legendary gear: the pieces a kill or a chest gave count towards the first-legendary guarantee (`LEGENDARY_FIRST`). */
export const legendaryCount = (drops: readonly Drop[]): number => drops.filter((drop) => drop.kind === 'gear' && drop.item.rarity === 'legendary').length;

/** `count` legendary pieces were given to the account by a kill or a chest. */
export const recordLegendaries = (stats: LifetimeStats, count: number): LifetimeStats =>
	count > 0 ? { ...stats, legendaries: stats.legendaries + count } : stats;

/** Skill pieces (fragments of any tier) that a boss kill put in the crafting bag: `stored` is what went in (a full stack drops nothing). */
export const recordSkillFragments = (stats: LifetimeStats, stored: Readonly<Record<string, number>>): LifetimeStats => {
	const n = Object.entries(stored).reduce((sum, [key, qty]) => sum + (skillPieceTier(key) !== null && qty > 0 ? Math.floor(qty) : 0), 0);
	return n > 0 ? { ...stats, skillFragments: stats.skillFragments + n } : stats;
};

/** Cores (tier 2 and up) a delivered craft added to the crafting bag: the pieces the stock holds now beyond what it held before the delivery. */
export const recordSkillCores = (stats: LifetimeStats, before: Readonly<Record<string, number>>, after: Readonly<Record<string, number>>): LifetimeStats => {
	let n = 0;
	for (const [key, qty] of Object.entries(after)) if ((skillPieceTier(key) ?? 0) >= 2) n += Math.max(0, Math.floor(qty) - Math.floor(before[key] ?? 0));
	return n > 0 ? { ...stats, skillCores: stats.skillCores + n } : stats;
};

/** The monster `type` beat the player (a defeat; a timeout or a retreat does not count). */
export const recordDeath = (stats: LifetimeStats, type: string): LifetimeStats => ({
	...stats,
	deaths: { ...stats.deaths, [type]: (stats.deaths[type] ?? 0) + 1 },
});

/** `n` crafts were delivered (a claim, a Collect all or an instant craft). */
export const recordCraft = (stats: LifetimeStats, n: number): LifetimeStats => (n > 0 ? { ...stats, crafted: stats.crafted + Math.floor(n) } : stats);

/** Gear the player crafted, by rarity: how many crafted pieces of each rarity the bag holds now beyond what it held before the delivery (a delivery only adds pieces). */
export const recordCraftedRare = (stats: LifetimeStats, added: Readonly<Record<string, number>>): LifetimeStats => {
	const entries = Object.entries(added).filter(([, n]) => n > 0);
	if (entries.length === 0) return stats;
	const craftedRare = { ...stats.craftedRare };
	for (const [rarity, n] of entries) craftedRare[rarity] = (craftedRare[rarity] ?? 0) + Math.floor(n);
	return { ...stats, craftedRare };
};

/** A respec was bought. */
export const recordRespec = (stats: LifetimeStats): LifetimeStats => ({ ...stats, respecs: stats.respecs + 1 });

/** The merchant bought `units` of a resource for `gold` (the server's trade step, IDL-319). */
export const recordSale = (stats: LifetimeStats, units: number, gold: number): LifetimeStats =>
	units > 0 ? { ...stats, unitsSold: stats.unitsSold + Math.floor(units), goldFromSales: stats.goldFromSales + Math.max(0, gold) } : stats;

/**
 * The first fight with a monster type discovers it (the "?" silhouette becomes the monster, on the map and in the combat window). Later fights keep the first time, so the same
 * stats object comes back untouched.
 *
 * Bestiary groundwork: `seen` and `kills` are the whole record a later bestiary needs (discovery as its gate, kill tiers of 100 / 200 / 300 per type for bonuses, read from `kills`).
 */
export const recordEncounter = (stats: LifetimeStats, type: string, nowMs: number): LifetimeStats =>
	stats.seen[type] ? stats : { ...stats, seen: { ...stats.seen, [type]: Math.max(1, Math.floor(nowMs)) } };

/** What the browser is told about the player's monsters: the discovered type ids and the kills per type. */
export interface BestiaryReport {
	seen: string[];
	kills: Record<string, number>;
	/** Mastery tiers claimed per type, the times a monster beat the player and the fastest win in ms (absent from an older server: read as none) */
	claimed?: Record<string, number>;
	/** Biome goal tiers claimed per biome (absent from an older server: read as none) */
	biomeClaimed?: Record<string, number>;
	deaths?: Record<string, number>;
	bestMs?: Record<string, number>;
}

export const bestiaryOf = (stats: LifetimeStats): BestiaryReport => ({
	seen: Object.keys(stats.seen),
	kills: stats.kills,
	claimed: stats.masteryClaimed,
	biomeClaimed: stats.biomeClaimed,
	deaths: stats.deaths,
	bestMs: stats.bestMs,
});

/** A chest opened: counted once, when the server pays it. */
/** A rock broken on the server (counted once, when its loot is paid): in all, per tier, and the Ember Coal it held. */
export const recordRock = (stats: LifetimeStats, tier: string, emberCoal = 0): LifetimeStats => ({
	...stats,
	rocks: stats.rocks + 1,
	rocksByTier: { ...stats.rocksByTier, [tier]: (stats.rocksByTier[tier] ?? 0) + 1 },
	emberCoal: stats.emberCoal + Math.max(0, Math.floor(emberCoal)),
});

export const recordChest = (stats: LifetimeStats): LifetimeStats => ({ ...stats, chests: stats.chests + 1 });

/** What an accepted save tells the counters. */
export interface SaveCount {
	nowMs: number;
	/** The accepted save's play seconds and owned tiles */
	playSeconds: number;
	tilesOwned: number;
	/** The previous accepted save's income per second (the rates the player was earning at), null for a first save */
	rates: Record<string, number> | null;
	/** A rebirth or a New Game: the land and play time start over, so the baselines are reset and nothing is added */
	newRun: boolean;
	/** The gold the accepted save holds: the lifetime peak (Hoarder) only ever rises. Absent: not counted. */
	gold?: number;
}

/** Whether enough time has passed since the last count for the save path to write the ledger for it. */
export const statsDue = (stats: LifetimeStats, nowMs: number): boolean => stats.at === 0 || nowMs - stats.at >= STATS_EVERY_MS;

/**
 * Counts what an accepted save adds: tiles bought (the rise of owned tiles since the last count, same run only) and income earned while playing (the previous save's
 * rates times the online seconds, which are the smaller of the play-time rise and the wall-clock time since the last count, so a wall-clock gap is never counted twice
 * as both away pay and income). The first count of a player, and the first after a rebirth or New Game, only set the baselines.
 */
export const countSave = (stats: LifetimeStats, save: SaveCount): LifetimeStats => {
	const base = {
		...stats,
		at: save.nowMs,
		playAt: save.playSeconds,
		tilesAt: save.tilesOwned,
		goldPeak: Math.max(stats.goldPeak, num(save.gold)),
	};
	if (save.newRun || stats.at === 0) return base;
	const onlineSec = Math.max(0, Math.min(save.playSeconds - stats.playAt, (save.nowMs - stats.at) / 1000));
	const income = { ...stats.income };
	if (save.rates && onlineSec > 0)
		for (const [key, perSec] of Object.entries(save.rates)) if (num(perSec) > 0) income[key] = (income[key] ?? 0) + num(perSec) * onlineSec;
	return { ...base, tiles: stats.tiles + Math.max(0, save.tilesOwned - stats.tilesAt), income };
};
