import { BIOME_RULES } from '@/config/biomeRules';
import { BUILDINGS_FLAG, IDOL_RULES } from '@/config/buildings';
import { CASTLE_UPGRADE } from '@/config/castle';
import { HARD_LIMITS } from '@/config/limits';
import { shortestUpgradeSec } from '@/lib/buildings';
import { castleDistance } from '@/lib/distance';
import { idolDef } from '@/catalog/idols';
import { MERCHANT_RESOURCE_PRICES, MERCHANT_UPGRADES } from '@/config/merchant';
import type { GrantTotals } from '@/lib/offline/ledger';
import type { BuildingUpgradeState, Resources } from '@/types/game';
import { forEachOwned, type World } from '@/utils/world';
import { derivedJobs, type SaveSummary } from './summary';
import { settleXp } from './xpModel';

/** The Lighthouse level the sale check allows for (Idol levels have no design limit, so the check no longer follows the hard limit; raise it with the Idol level cap). */
const IDOL_SELL_CHECK_LEVEL = 10;

/**
 * Plausibility checks between two consecutive saves of one player, run on the SERVER with the SERVER's clock, from the
 * summaries alone (no state is opened). Structural forgery (impossible items, points, tiles) is refused earlier by
 * `sanitizeSave`; "the land and balance are worth more than the game could have paid" is `netWorth.ts`.
 *
 * Nothing here refuses a save or penalises an account. Every finding becomes a flag stored next to the save (read by `check-live-saves`), and a few
 * make the server clamp a number or pay from the last trusted economy (see {@link FLAG_POLICY}). Legitimate bursts exist (chests, kills, merchant sales,
 * rebirth), so gains get a generous allowance on top of what the income rates explain.
 */
export const VERIFY = {
	/** A save cannot hold more play time than real time passed (plus a little slack for clock rounding and tick batching). */
	playtimeSlack: 1.05,
	playtimeGraceSec: 30,
	/** Income that rates x play time explain is multiplied by this before a gain counts as suspicious. */
	gainSlack: 1.5,
	/** One-off gains (chests, loot, sales) are allowed up to this many seconds of current income, plus a floor. */
	burstSec: 900,
	/** Flat part of the gold allowance (IDL-167: it was 10,000 per save, up to ~2.9 million gold a day at the 5-minute heartbeat; the rest now grows with the account). */
	goldFloor: 1_000,
	/** The share of the previous balance a save may add on top (a rich account has bigger legitimate bursts, a poor one almost none). */
	goldFloorShare: 0.02,
	/** The best a maxed Haggler plus the Lighthouse at its hard ceiling pay on a sale (+30 % and +20 %): stock sold at the merchant is judged at this multiple of the base price. */
	sellBonusMax: 1 + MERCHANT_UPGRADES.haggler.maxLevel * MERCHANT_UPGRADES.haggler.effectPerLevel + (IDOL_SELL_CHECK_LEVEL * IDOL_RULES.perLevel) / 100,
	/** Relative slack on the comparison itself: past 2^53 a double cannot tell neighbouring balances apart (IDL-112). */
	relativeTolerance: 1e-9,
	/** Without a previous save the whole balance has to be explained by the current income over the play time. */
	baselineSlack: 3,
	baselineBurstSec: 3600,
	/** A first save with at most this much play time counts as a fresh start (ranking-eligible). */
	freshStartSec: 900,
	/** A castle upgrade's timer cannot run faster than real time (same slack as the play time). */
	castleSlack: 1.05,
	castleGraceSec: 30,
} as const;

export interface Snapshot {
	summary: SaveSummary;
	/** Server time when this save was accepted (ms). */
	serverSavedAt: number;
}

export type SaveFlag =
	| 'baseline_rich'
	| 'networth_exceeds'
	| 'playtime_regress'
	| 'playtime_fast'
	| 'gold_jump'
	| 'xp_jump'
	| 'gems_increase'
	| 'prestige_regress'
	| 'castle_jump'
	| 'timer_jump'
	| 'building_copies'
	| 'discovered_illegal'
	| 'biome_locked'
	| 'biome_too_near'
	| 'ember_jump';

/**
 * What the server does when a flag fires, recorded in one place instead of scattered through the pipeline:
 *  - `flag`: accepted as sent and recorded; nothing the server pays out depends on the claim being right (away pay included: a flag never stops a claim). A flag costs the account nothing: no ranking loss, no refusal.
 *  - `clamp`: accepted, but the server replaces the claimed number with the one it can explain (XP, Embers, gems), or pays from the last trusted
 *    economy (`trustedEconomy.ts`: castle level, rates, merchant levels); the flag stays.
 */
export type FlagDecision = 'flag' | 'clamp';

/**
 * The flags and what the server does with each. Meaning of each flag:
 *
 * - `baseline_rich`: the first save holds more gold than its rates and play time explain.
 * - `networth_exceeds`: land, buildings, castle, merchant levels, gold and stock worth more than income x time x 3 + 3,600 s of burst (`netWorth.ts`).
 * - `playtime_regress`: play time went back within a run. `playtime_fast`: more play time than real time passed (x1.05 + 30 s).
 * - `gold_jump`: gold gain above income x time x 1.5 + burst + 1,000 + 2% of the balance + server grants.
 * - `xp_jump`: XP above what bought tiles, play time and server payouts explain ({@link XP_MODEL}).
 * - `gems_increase`: gems above the server's balance. `prestige_regress`: rebirths or Embers earned went down.
 * - `timer_jump`: a building level or timer faster than real time (the building system, off unless `BUILDINGS_FLAG` is on): the same rule as `castle_jump`, with the buildings sharing the castle's builder. A new building is level 1; every later level needs a running upgrade whose timer the real time between the saves covers.
 * - `building_copies`: one Producer or Extractor stands more often than the save's own Ember Building Slots levels (1 + the level) and the ledger's Gem shop slot allow. It only records.
 * - `discovered_illegal`: the save's `discovered` list names a biome that neither its map, the previous save's map nor the stored list holds. The server stores the list without it.
 * - `biome_locked`: the map owns a tile of a biome the save's rebirth count has not opened (`BIOME_RULES.unlockAfterRebirths`; the map resets on a rebirth, so a run only ever rolls its own). `biome_too_near`: the map owns a tile
 *   nearer the castle than its biome's `BIOME_RULES.minCastleDistance`, for a biome the previous save's map did not hold (a map rolled before the distance rules keeps its old tiles unflagged). Both only record ({@link mapBiomeFlags}).
 * - `castle_jump`: castle level or timer faster than real time. It only records: a browser left open or asleep, an auto-clicker or a late save trips it in normal play, and a forged level's cost is what `networth_exceeds` clamps. A baseline frozen by the net-worth check keeps its timer running on the server clock ({@link trustedEconomy}) and is believed again once the real time covers the claim (`believableAfterFreeze`). `ember_jump`: Embers above what the last save's castle and land can pay ({@link EMBER_MODEL}).
 *
 * No flag refuses a save, and none takes an account out of the rankings. A structurally invalid save is refused earlier, by `sanitizeSave`.
 *
 * @category Saves & Server/Accepting a save
 * @order 2
 */
export const FLAG_POLICY: Readonly<Record<SaveFlag, FlagDecision>> = {
	baseline_rich: 'flag', // a first save holds a whole history (an imported or older game): nothing to compare with, so it cannot be refused
	networth_exceeds: 'clamp', // land, buildings, castle and merchant levels are paid from the last trusted rates, not the claimed ones
	playtime_regress: 'flag', // going back to an older save is the player's choice
	playtime_fast: 'flag', // more play time than real time passed: recorded only (a browser left open or put to sleep, an auto-clicker, a clock change are normal play); the XP check bounds what play time can pay
	gold_jump: 'flag', // more gold than income, stock and the server's grants explain: recorded, and the gold stays out of the deeds ({@link FORGED_GOLD_FLAGS})
	xp_jump: 'clamp',
	gems_increase: 'clamp', // gems are the ledger's: with a ledger the server pays its own balance, never the claimed one
	prestige_regress: 'flag', // a New Game or an older save
	castle_jump: 'flag', // recorded only: a castle or building level is paid as claimed, what it cost is judged by `networth_exceeds` (a browser left open or put to sleep, an auto-clicker or a save that came late are normal play)
	timer_jump: 'flag',
	building_copies: 'flag', // more copies of a Producer or Extractor than the save's Ember Building Slots and the ledger's Gem slot allow: recorded only
	discovered_illegal: 'flag', // a discovered biome that neither the map, the previous save nor the stored list explains: left out of the stored list ({@link settleDiscovered}), recorded
	biome_locked: 'flag', // a tile of a biome the rebirth count has not opened: recorded only (the tile's output is what `networth_exceeds` judges)
	biome_too_near: 'flag', // a tile nearer the castle than its biome may roll: recorded only
	ember_jump: 'clamp',
};

/**
 * The flags that say the land or the gold a save claims cannot be explained (a forged map or purse). Only these keep a save's land facts and gold out of the deeds ({@link FORGED_LAND_FLAGS}, {@link FORGED_GOLD_FLAGS}):
 * a save that tripped some other check (a castle timer, XP, a rebirth count, going back to an older save) says nothing against its tiles or its gold, so an honest player is not locked out of the deeds by it.
 *
 * @category Progression/Achievements
 * @order 6
 */
export const FORGED_LAND_FLAGS: ReadonlySet<SaveFlag> = new Set<SaveFlag>(['baseline_rich', 'networth_exceeds', 'playtime_fast']);
export const FORGED_GOLD_FLAGS: ReadonlySet<SaveFlag> = new Set<SaveFlag>(['baseline_rich', 'networth_exceeds', 'playtime_fast', 'gold_jump']);

/**
 * `grants`: what the server itself handed out since the previous save (income while away, chest and kill rewards): a save may
 * contain that much more than its income explains. When it is given the server also holds the gem balance, so the gem check
 * happens against that balance in the pipeline instead of here.
 */
/** The most of a build timer the player's cuts may have taken off in this step: the larger of the two saves' `buildTimeReduction` (Master Builders plus the Dwarf Statue, never above 60 %). */
const maxBuildTimeCut = (before: SaveSummary, next: SaveSummary): number =>
	Math.min(IDOL_RULES.buildTimeCap / 100, Math.max(before.derived.buildTimeReduction ?? 0, next.derived.buildTimeReduction ?? 0));

/** What the healing rule needs when the previous save is a frozen baseline: the real seconds since the last save the server believed, and the builders and remembered Idol levels the timers are judged with. */
interface FrozenCheck {
	sinceTrustedSec: number;
	trustedIdols: Record<string, number>;
	gemBuilders: number;
}

/**
 * The way out of a frozen account whose trusted save had no upgrade running (the self-heal rule; with one running, the frozen timer that keeps counting down on the server clock is the way out, IDL-250). After a `castle_jump` / `timer_jump` the server pays from the last trusted save, and a claim many levels ahead of it can never pass the one-level-per-save rule, so every later save of an honest
 * account (one that was left running for a night, say) raised the flag again and the freeze never ended. The frozen summary now remembers when it was last believed (`derived.trustedAt`), and a claim is believed once the real time since then covers all the
 * timers it needs: every castle level above the trusted one, every building level above the trusted one (a building not in the trusted save is born at level 1), and the part of each running upgrade that is already done, each at the shortest timer the
 * player's build-time cuts allow, against `builders` upgrades running side by side. A claim that needs more time than has passed stays flagged, so a forged jump is still refused and only ever pays once the clock has caught up with it.
 *
 * @category Saves & Server/Accepting a save
 * @order 8
 * @formula
 * work     = (sum of the timers of every claimed level above the trusted one + the done part of each running upgrade) x (1 - build-time cut)
 * believed = castle work <= seconds since the last trusted save x 1.05 + 30 s (the castle's levels follow one another), all work <= seconds x builders x 1.05 + 30 s, and the builders in use are within what the account has
 */
const believableAfterFreeze = (before: SaveSummary, next: SaveSummary, frozen: FrozenCheck): boolean => {
	// a baseline with an upgrade running has a timer that carries on by itself on the server clock (IDL-250): that is the way out then
	if (before.derived.castleUpgrade || derivedJobs(before.derived).jobs.length > 0) return false;
	const cut = maxBuildTimeCut(before, next);
	const keep = 1 - cut;
	let work = 0;
	if (next.castleLevel < before.castleLevel) return false;
	for (let level = before.castleLevel; level < next.castleLevel; level++) {
		const duration = CASTLE_UPGRADE.durationsSec[level - 1];
		if (duration === undefined) return false;
		work += duration * keep;
	}
	const castle = next.derived.castleUpgrade;
	if (castle) {
		const duration = CASTLE_UPGRADE.durationsSec[castle.toLevel - 2];
		if (castle.toLevel !== next.castleLevel + 1 || duration === undefined) return false;
		work += Math.max(0, duration * keep - castle.remainingSec);
	}
	// the castle's levels follow one another (one castle upgrade at a time): they cannot be spread over the builders
	const allowedSec = frozen.sinceTrustedSec * VERIFY.castleSlack + VERIFY.castleGraceSec;
	if (work > allowedSec) return false;
	const trusted = before.derived.buildings ?? {};
	for (const [id, level] of Object.entries(next.derived.buildings ?? {})) {
		const idol = idolDef(id);
		const old = trusted[id];
		if (old !== undefined && level < old) return false;
		const from = old ?? (idol && level <= (frozen.trustedIdols[idol.biome] ?? 0) ? level : 1);
		for (let to = from + 1; to <= level; to++) work += shortestUpgradeSec(to, !!idol) * keep;
	}
	const jobs = derivedJobs(next.derived).jobs;
	for (const job of jobs) {
		if (job.remainingSec <= 0) return false;
		work += Math.max(0, shortestUpgradeSec(job.toLevel, !!idolDef(job.building)) * keep - job.remainingSec);
	}
	const builders = Math.min(HARD_LIMITS.builders, 1 + frozen.gemBuilders + Math.max(0, (next.derived.builders ?? 1) - 1));
	const running = (s: SaveSummary) => derivedJobs(s.derived).jobs.length + (s.derived.castleUpgrade ? 1 : 0);
	if (running(next) > Math.max(builders, running(before))) return false;
	return work <= frozen.sinceTrustedSec * builders * VERIFY.castleSlack + VERIFY.castleGraceSec;
};

/**
 * The castle upgrade is a timer the server can check from two summaries: it runs at most as fast as real time. So a new castle level is
 * only believable when an upgrade was running and the real time between the saves covers what was left of its timer, and a running timer
 * cannot have lost more seconds than passed. (Setting `remainingSec` to 0 in a save, or a level the timer never paid for, is a jump.)
 */
const castleJumped = (before: SaveSummary, next: SaveSummary, elapsedSec: number, frozen: FrozenCheck | null): boolean =>
	castleStepJumped(before, next, elapsedSec) && !(frozen && believableAfterFreeze(before, next, frozen));

const castleStepJumped = (before: SaveSummary, next: SaveSummary, elapsedSec: number): boolean => {
	const allowed = elapsedSec * VERIFY.castleSlack + VERIFY.castleGraceSec;
	const was = before.derived.castleUpgrade;
	const now = next.derived.castleUpgrade;
	// a NEW upgrade cannot be shorter than its timer allows with the most the player's build-time cuts (Master Builders, the Dwarf Statue, capped at 60 %) could take off: a forged short timer is a jump
	if (now && !(was && was.toLevel === now.toLevel)) {
		const min = Math.floor((CASTLE_UPGRADE.durationsSec[now.toLevel - 2] ?? 0) * (1 - maxBuildTimeCut(before, next)));
		if (now.remainingSec + allowed < min) return true;
	}
	if (next.castleLevel > before.castleLevel) {
		// every level needs its own upgrade: more than one level between two saves, or a level with no running upgrade behind it, is a jump
		return next.castleLevel > before.castleLevel + 1 || !was || was.toLevel !== next.castleLevel || was.remainingSec > allowed;
	}
	// still the same level: a timer that carries on must not have run faster than the clock
	return !!was && !!now && was.toLevel === now.toLevel && was.remainingSec - now.remainingSec > allowed;
};

/**
 * The building timers, judged like the castle's: a building is born at level 1 (an Idol is built at its first level through a timer of its own), every later level needs an upgrade that was running in the previous save for this very level
 * and whose remaining time the real seconds between the saves cover, and a running timer cannot have lost more seconds than passed. Several can run at once, but never more than the account has builders (`builders`: the Gem shop's, from the ledger,
 * plus the save's own, with the castle's upgrade counted too). Always false while the building system is off.
 */
const timerJumped = (
	before: SaveSummary,
	next: SaveSummary,
	elapsedSec: number,
	trustedIdols: Record<string, number> = {},
	gemBuilders = 0,
	frozen: FrozenCheck | null = null,
): boolean => timerStepJumped(before, next, elapsedSec, trustedIdols, gemBuilders) && !(frozen && believableAfterFreeze(before, next, frozen));

const timerStepJumped = (before: SaveSummary, next: SaveSummary, elapsedSec: number, trustedIdols: Record<string, number>, gemBuilders: number): boolean => {
	if (!BUILDINGS_FLAG.enabled) return false;
	const allowed = elapsedSec * VERIFY.castleSlack + VERIFY.castleGraceSec;
	const was = derivedJobs(before.derived).jobs;
	const now = derivedJobs(next.derived).jobs;
	const prev = before.derived.buildings ?? {};
	const pool = [...was];
	for (const [id, level] of Object.entries(next.derived.buildings ?? {})) {
		const old = prev[id];
		if (old === undefined) {
			// a building is born at level 1; an Idol the account has learned is placed again for free at the level it remembers (the ledger's record)
			const idol = idolDef(id);
			if (level > 1 && !(idol && level <= (trustedIdols[idol.biome] ?? 0))) return true;
			continue;
		}
		if (level < old) return true;
		if (level > old) {
			// each level needs its own finished upgrade from the previous save
			const at = pool.findIndex((job) => job.toLevel === level && job.remainingSec <= allowed && (job.building === undefined || job.building === id)); // a credit belongs to the building that owns the job (older rows carry no id)
			if (level > old + 1 || at < 0) return true;
			pool.splice(at, 1);
		}
	}
	const same = (a: BuildingUpgradeState, b: BuildingUpgradeState) => a.toLevel === b.toLevel && a.x === b.x && a.y === b.y;
	for (const job of now) {
		if (job.remainingSec <= 0) return true; // a finished timer is applied and removed at once: a save that still carries one is forged
		const old = was.find((w) => same(w, job));
		if (!old) {
			// a NEW building upgrade cannot be shorter than its timer allows with the most the build-time cuts could take off
			const min = Math.floor(shortestUpgradeSec(job.toLevel, !!idolDef(job.building)) * (1 - maxBuildTimeCut(before, next)));
			if (job.remainingSec + allowed < min) return true;
		} else if (old.remainingSec - job.remainingSec > allowed) return true; // a timer that carries on must not have run faster than the clock
	}
	// more timers than builders: only a new one counts against the limit (a save that already ran more is not made worse)
	const running = (s: SaveSummary) => derivedJobs(s.derived).jobs.length + (s.derived.castleUpgrade ? 1 : 0);
	const builders = Math.min(HARD_LIMITS.builders, 1 + gemBuilders + Math.max(0, (next.derived.builders ?? 1) - 1));
	return running(next) > Math.max(builders, running(before));
};

/** Gold-equivalent income per second: gold plus every sellable resource at the merchant's best price (stock sold is gold gained). */
const goldWorthRate = (summary: SaveSummary): number => {
	let perSec = summary.rates.gold;
	for (const [key, price] of Object.entries(MERCHANT_RESOURCE_PRICES) as [keyof Resources, number][])
		perSec += (summary.rates[key] ?? 0) * price * VERIFY.sellBonusMax;
	return perSec;
};

/**
 * The biome rules of the map, checked tile by tile (IDL-434): a purchase rolls its biome on the server's rules ({@link biomeVerdicts}), so an owned tile of a biome the run's rebirth count has not opened (`biome_locked`),
 * or nearer the castle than its biome's minimum distance (`biome_too_near`), is a map the game could not have rolled. The distance check skips the biomes in `previousBiomes` (the previous save's map), so a map
 * rolled before the distance rules existed is not flagged on every save; a first save is judged in full. Pure; flags only ({@link FLAG_POLICY}).
 *
 * @category Saves & Server/Accepting a save
 * @order 8
 */
export const mapBiomeFlags = (tiles: World, rebirths: number, previousBiomes: readonly string[] = []): SaveFlag[] => {
	let locked = false;
	let tooNear = false;
	forEachOwned(tiles, (tile, x, y) => {
		const biome = tile.biome;
		if ((BIOME_RULES.unlockAfterRebirths[biome] ?? 0) > rebirths) locked = true;
		const min = BIOME_RULES.minCastleDistance[biome];
		if (min !== undefined && !previousBiomes.includes(biome) && castleDistance({ x, y }) < min) tooNear = true;
	});
	return [...(locked ? (['biome_locked'] as const) : []), ...(tooNear ? (['biome_too_near'] as const) : [])];
};

/**
 * Runs every plausibility check between two consecutive saves and returns the flags that fired; see {@link FLAG_POLICY} for what each one means and does.
 *
 * @category Saves & Server/Accepting a save
 * @order 7
 */
export const verifyTransition = (
	prev: Snapshot | null,
	next: SaveSummary,
	nowMs: number,
	grants?: GrantTotals,
	trustedIdols?: Record<string, number>,
	gemBuilders = 0,
	gemSlots = 0,
): SaveFlag[] => {
	const flags = new Set<SaveFlag>();

	if (!prev) {
		// First save of this account (often an existing player's whole history): can only be sanity checked
		const rate = next.rates.gold;
		const explained = rate * next.playSeconds * VERIFY.baselineSlack + rate * VERIFY.baselineBurstSec + VERIFY.goldFloor;
		if (next.gold > explained) flags.add('baseline_rich');
		if (settleXp(null, next, nowMs, grants).clamped) flags.add('xp_jump');
		return [...flags];
	}

	const before = prev.summary;
	const elapsedSec = Math.max(0, (nowMs - prev.serverSavedAt) / 1000);
	const playedSec = next.playSeconds - before.playSeconds;
	const sameRun = next.rebirths === before.rebirths;

	if (sameRun && playedSec < -1) flags.add('playtime_regress');
	if (playedSec > elapsedSec * VERIFY.playtimeSlack + VERIFY.playtimeGraceSec) flags.add('playtime_fast');

	if (next.rebirths < before.rebirths || next.legacyEarned < before.legacyEarned) flags.add('prestige_regress');
	if (!grants && next.gems > before.gems) flags.add('gems_increase'); // without a ledger gems have no source in the game

	// the time-shift potions the server paid since the last save (`granted.shiftSec`) let the timers run that many seconds ahead
	const timerSec = elapsedSec + Math.max(0, grants?.shiftSec ?? 0);
	// a frozen baseline (the server pays from an older save than the previous one) remembers when it was last believed
	const trustedAt = before.derived.trustedAt;
	const frozen: FrozenCheck | null =
		trustedAt === undefined ? null : { sinceTrustedSec: Math.max(0, (nowMs - trustedAt) / 1000), trustedIdols: trustedIdols ?? {}, gemBuilders };
	/**
	 * Copies of one Producer or Extractor: the save's own Ember shop levels (`derived.emberCopies`, 1 + its Building Slots levels) plus the Gem shop's slot, which is the ledger's. A row from before the field allows the Ember shop's most (3).
	 * Ember purchases have no ledger of their own, and need none: `sanitizeSave` refuses a shop that costs more than the Embers ever earned, and those Embers are the server's (`settleEmbers`, the server-run
	 * rebirth), clamped before this summary is made. So a Building Slots level the save claims was paid for with real Embers (IDL-411).
	 */
	if ((next.derived.maxCopies ?? 0) > Math.min(HARD_LIMITS.buildingCopies, (next.derived.emberCopies ?? 3) + Math.max(0, Math.min(1, gemSlots))))
		flags.add('building_copies');
	if (sameRun && castleJumped(before, next, timerSec, frozen)) flags.add('castle_jump');
	if (sameRun && timerJumped(before, next, timerSec, trustedIdols, gemBuilders, frozen)) flags.add('timer_jump');

	if (sameRun) {
		const played = Math.max(0, playedSec);
		const rate = Math.max(goldWorthRate(before), goldWorthRate(next));
		/**
		 * What may have been added to the balance since the previous save: income over the time played; selling the stock the previous save held
		 * (it was earned before, so it is no burst of the income); a burst bounded by the time that REALLY passed, not a flat amount per upload;
		 * a floor that grows with the balance; and what the server itself granted. A row from before the stock was recorded keeps the old burst.
		 */
		const stock = before.derived.stockWorth;
		const burst = stock === undefined ? rate * VERIFY.burstSec : stock + rate * Math.min(VERIFY.burstSec, elapsedSec);
		const floor = VERIFY.goldFloor + VERIFY.goldFloorShare * Math.max(0, before.gold);
		const tolerance = VERIFY.relativeTolerance * Math.max(Math.abs(next.gold), Math.abs(before.gold));
		const goldAllowed = rate * played * VERIFY.gainSlack + burst + floor + tolerance + (grants?.gold ?? 0);
		if (next.gold - before.gold > goldAllowed) flags.add('gold_jump');
	}

	// XP is lifetime progress (it carries over a rebirth) and is judged by the server's model of it: see xpModel.ts
	if (settleXp(prev, next, nowMs, grants).clamped) flags.add('xp_jump');

	return [...flags];
};
