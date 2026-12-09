/**
 * What the browser keeps, what the server keeps, and what the server decides.
 *
 * **The rule of the game.** The game needs an account; the only exception is the guest game (`/guest`), which runs this same engine in the browser against local stand-ins for the database and never talks to the server (`src/lib/guest`). The browser holds the game state and runs the economy (income, purchases, the map, the farm, the merchant's prices, stat allocation, rebirth bookkeeping).
 * The server owns what is worth cheating for: when chests and monsters appear and where they stand, every kill and chest reward, every fight, the gem balance, the bag and worn gear, away-time pay, the XP ceiling and the Ember bound.
 * The server judges the browser's save by plausibility, not by replaying actions.
 *
 * **What the server guarantees (and what it cannot)**
 *
 * | Guarantee | How |
 * | --- | --- |
 * | Away time is server time | `now - max(ledger.anchor_at, last accepted save)` on the server clock; the client sends no duration |
 * | Value only comes from server answers | income while away, chest and kill rewards and gems are computed by the server; the grant ledger (`granted`) holds the lifetime totals, and the save verifier allows a gain only up to `income x time + what the server granted since the last save` |
 * | Rolls cannot be re-rolled or predicted | a reward is seeded by `HMAC(LOOT_SECRET, userId / run / kind / ordinal)` ({@link sealedRng}); the ordinal is consumed on the server, a repeated request with the same key replays the stored answer |
 * | Opening 5 chests in 5 seconds earns nothing extra | a chest opens only against a **ticket** the server minted from its own clock; no ticket, no reward. The same logic catches a forged gold jump in the next upload (`gold_jump`, `networth_exceeds`) |
 * | Gems are the server's | `player_ledger.gems` is the balance; an upload can never raise it (a larger number is flagged `gems_increase` and replaced by the ledger balance); a new account starts at the 1000 gift at most |
 * | Two browsers cannot both claim | every ledger write is a compare-and-swap on `ver` |
 *
 * **Who checks what**
 *
 * | Thing | Browser | Server |
 * | --- | --- | --- |
 * | Time | game time from `performance.now()`, a tick is clamped to 0...300 s, castle timers count tick time | away time is the server clock since the last save or claim; claims are idempotent and compare-and-swap |
 * | Clicks | only trusted clicks on the map pay; shared token buckets (burst 8, 5/s, long-run 1.5/s) | none needed: click income is bounded by the save checks |
 * | Merchant | buy rounds up, sell rounds down, shelf price is 5x the sell value; tests sweep every resource | none |
 * | Edited save text | `sanitizeSave` rejects impossible data and recomputes derived values | the cloud copy is rebuilt from the sanitized state; gold, XP and gems are checked against income and grants |
 * | XP and level | save floor (XP the owned tiles must have produced) | `xpModel.ts` clamps a save's XP to what bought tiles, play time and server payouts can explain; the browser takes the lower number (`applyServerXp`) |
 * | Chests, kills, gems | none: a chest opens only against a server ticket | sealed rolls, the ledger holds the gem balance, a save can never raise it |
 * | Monsters and fights | none: the browser only displays and asks | the server places monsters, runs every fight and pays the win; HP, mana and potions are the ledger's |
 * | Gold jumps / forged land | none | the flags of {@link FLAG_POLICY}: stored and the save is accepted; a flag only records, or clamps a number the server can explain, and never costs the account its ranking |
 * | Rebirth | needs castle >= 6 and 400 tiles (+50 per rebirth); points computed in the store; shop spending is checked by the point-conservation rule on every load | the ledger starts a new run (sealed rolls never repeat) |
 * | Settings in `localStorage` | cosmetic only | not stored |
 *
 * **Honest limits.** A cheater who stays inside the spending bound (about 3x honest progress) is not caught; flags only record. The save text is not signed; editing localStorage is easy and the server is what is trusted.
 * Gear and bag contents cannot be verified from a save, which is why the server owns them and never builds them from an upload. Gems cannot be raised by a save; the first save of an existing player cannot be delta-checked.
 * Tile purchases, building costs, farm and castle upgrades are paid in the browser, not by the server. Monsters and chests are placed by the server ({@link placeTickets}). The level a kill is paid at is not claimed by the client:
 * it comes from the ticket's spawn level and age ({@link levelAtAge}). Enforcing the checks and server-run economy actions are planned (`docs/plan/ROADMAP.md`); the inventory is already the server's.
 *
 * @title The server's rule and the threat model
 * @category Saves & Server/Threat model
 * @order 1
 * @see acceptSave, FLAG_POLICY
 */
import { PLAYER_CLASSES, type PlayerClassId } from '@/config/playerClasses';
import { sha256Hex } from '@/lib/sha256';
import { STARTING_GEMS } from '@/config/economy';
import { countSave, emptyStats, statsDue } from '@/lib/offline/stats';
import { grantedSeenAfterSave, settleTrades } from '@/lib/offline/trade';
import { emptyBank } from '@/lib/offline/tickets';
import { inventoryFromCore, rebirthInventory, stampInventory, starterInventory } from '@/lib/offline/inventory';
import { seedLedger, subtractTotals, type Ledger, type LedgerRepo } from '@/lib/offline/ledger';
import { fitParagon, paragonBonusPoints, paragonSpent, type Paragon } from '@/lib/offline/paragon';
import { ATTR_KEYS, attrsFromCore, clearedAttrs, fitAttrs, levelOfXp, stateWithAttrs, type Attrs } from '@/lib/offline/attrs';
import { SAVE_SCHEMA, decodeSave, packBody, sealWire, type SaveBody } from '@/lib/saveFormat';
import { clampIdolTiles, settleIdols, sameIdols } from './idolTrust';
import { readDiscovered, settleDiscovered, unlockedBy } from '@/lib/discovery';
import { BUILDINGS_FLAG } from '@/config/buildings';
import { checkNetWorth } from './netWorth';
import { summarize, type SaveSummary } from './summary';
import { settleXp } from './xpModel';
import { clampPrestige, settleEmbers } from './emberModel';
import { stampShopFromServer } from '@/lib/emberShopMigration';
import { prestigeOfCore } from '@/lib/offline/prestigeOfCore';
import { rebirthRecordOf, type RebirthRecord } from './rebirthHistory';
import { gemBuildersOf, gemCraftOf } from '@/config/gemShop';
import type { PrestigeState } from '@/types/game';
import { calculateLevel, reconcileCharacter } from '@/utils/game/character';
import { restoreMerchantLevels, sameRunAs, trustedEconomy } from './trustedEconomy';
import { FORGED_GOLD_FLAGS, FORGED_LAND_FLAGS, VERIFY, mapBiomeFlags, verifyTransition, type SaveFlag, type Snapshot } from './verify';

/** Accepted saves are copied into the history when this long passed since the last copy (not every N revisions: event saves make the revision count race ahead of the clock). */
export const HISTORY_EVERY_MS = 30 * 60_000;
/** How many history copies are kept per player, and how many extra pinned ones. */
export const HISTORY_KEEP = 6;
export const PINNED_KEEP = 3;

type Headline = Pick<SaveSummary, 'rebirths' | 'level' | 'tilesOwned'>;

/**
 * True when a new save holds less than the one it replaces: fewer rebirths, or the same rebirths with a lower level or fewer tiles (a rebirth
 * resets level and tiles, so a higher rebirth count never counts). The replaced save is then pinned in the history, like a New Game's (`PINNED_KEEP`).
 *
 * @category Saves & Server/Accepting a save
 * @order 10
 */
export const losesProgress = (previous: Headline, next: Headline): boolean =>
	next.rebirths < previous.rebirths || (next.rebirths === previous.rebirths && (next.level < previous.level || next.tilesOwned < previous.tilesOwned));
/**
 * Saves from one player are accepted at most this often (an honest client sends every ~90 s).
 *
 * @category Saves & Server/Accepting a save
 * @order 6
 */
export const MIN_SAVE_INTERVAL_MS = 10_000;

/**
 * The `core` a stored save keeps: the canonical body without the map, the server's gem balance (`gems`, null = the body's own), and the Idols' combat bonuses
 * (`idolFx`, absent with none) that the fight profile reads (`profile.ts`). `acceptSave` and the operator's `restore-save` both build it here.
 */
export const storedCore = (body: SaveBody, summary: SaveSummary, gems: number | null): SaveBody => {
	const idol = summary.derived.idol;
	return {
		...(gems === null ? body : { ...body, gems }),
		...(idol &&
		(idol.damagePct ||
			idol.hpArmorPct ||
			idol.merchantSellPct ||
			idol.maxHpPct ||
			idol.critDamagePct ||
			idol.lifeLeechPct ||
			idol.bossTimerSec ||
			idol.potionPowerPct)
			? {
					idolFx: {
						damagePct: idol.damagePct,
						hpArmorPct: idol.hpArmorPct,
						// the Paragon upgrades the fight profile reads (docs/plan/paragon.md), absent with none
						...(idol.maxHpPct ? { maxHpPct: idol.maxHpPct } : {}),
						...(idol.critDamagePct ? { critDamagePct: idol.critDamagePct } : {}),
						...(idol.lifeLeechPct ? { lifeLeechPct: idol.lifeLeechPct } : {}),
						...(idol.bossTimerSec ? { bossTimerSec: idol.bossTimerSec } : {}),
						...(idol.potionPowerPct ? { potionPowerPct: idol.potionPowerPct } : {}),
						...(idol.merchantSellPct ? { merchantSellPct: idol.merchantSellPct } : {}),
					},
				}
			: {}),
	};
};

/** The map: large, changes only when land is bought or built on. Stored apart so a save that did not change it never rewrites it. */
export interface WorldPart {
	hash: string;
	land: unknown;
	extra: unknown;
	tiles: number;
}

/**
 * One stored save. `core` is everything but the map (small); `world` is the map and is only present when it was asked for.
 * Everything else is derived by the server and lives in typed columns.
 */
export interface StoredSave {
	rev: number;
	schema: number;
	core: SaveBody;
	worldHash: string;
	world?: WorldPart;
	summary: SaveSummary;
	flags: SaveFlag[];
	auditRatio: number;
	freshStart: boolean;
	/** Saved through a non-production server (local dev, preview): never ranked. Sticky. */
	testAccount: boolean;
	serverSavedAt: number;
	createdAt: number;
	/** When the history last got a full copy of this player's game. */
	lastArchiveAt: number;
}

/** What the leaderboard row of an account holds (the display name comes from the profile, never from the save). */
export interface StatsRow {
	displayName: string;
	trusted: boolean;
}

/** Storage behind the pipeline; Supabase in the app, a Map in tests. */
export interface SaveRepo {
	/** The small row. With `world` the map comes along (needed to give a save back or to keep a copy, never to verify one). */
	load(userId: string, options?: { world?: boolean }): Promise<StoredSave | null>;
	/**
	 * Atomically: replace (or, with `baseRev` 0, create) the save if it is still at `baseRev`, store `world` when given,
	 * and update the leaderboard row. False when someone else got there first.
	 */
	commit(userId: string, baseRev: number, save: StoredSave, world: WorldPart | null, stats: StatsRow): Promise<boolean>;
	/** Keeps a copy of a full save (map included) and drops all but the newest `keep` unpinned ones. */
	archive(userId: string, save: StoredSave, keep: number): Promise<void>;
	/** Keeps a copy of a full save that ordinary trimming never drops (only the newest `keep` pinned ones stay). */
	pin(userId: string, save: StoredSave, keep: number): Promise<void>;
	/**
	 * Keeps a copy of a full save for good (the new chapter's archive, IDL-76): flagged `epoch_archive`, so neither the pinned nor the ordinary trimming ever drops it. Unlike `pin` it
	 * THROWS when the copy could not be stored, because the caller deletes the save right after. Optional: a store without it cannot run the new chapter reset.
	 */
	pinChapter?(userId: string, save: StoredSave): Promise<void>;
	/** Keeps the record of a rebirth (the Rebirths tab); recording the same rebirth twice changes nothing. Optional: a store without history just has none. */
	recordRebirth?(userId: string, record: RebirthRecord): Promise<void>;
	/** Deletes the player's save (the map and the leaderboard row go with it) and the record of their rebirths: a New Game. */
	remove?(userId: string): Promise<void>;
}

export type SaveOutcome =
	| {
			kind: 'ok';
			rev: number;
			serverSavedAt: number;
			flags: SaveFlag[];
			/** The authoritative gem balance (the ledger's), when there is one */ gems?: number;
			/** The XP the server kept, only when the save held more than it could have earned (the browser takes the lower number) */ xp?: number;
			/** The Embers and rebirths the server kept, only when the save held more than a rebirth could have paid (the browser takes them) */ prestige?: PrestigeState;
			/** Set when the server paid this save from the last trusted economy instead of the claimed one (IDL-167); the flags say why */ economy?: 'trusted';
			/** Set when this save replaced one that held more (a New Game, or a browser re-basing a game that is behind): that save was pinned in the history first */
			replaced?: { fromRev: number; level: number; tilesOwned: number; playSeconds: number };
	  }
	| { kind: 'conflict'; rev: number; serverSavedAt: number }
	| { kind: 'invalid'; reason: string }
	| { kind: 'too_soon'; retryAfterMs: number };

const hashWorld = (land: unknown, extra: unknown): string => sha256Hex(JSON.stringify([land, extra]));

/** Splits a canonical save body into the small part and the map. */
export const splitBody = (body: SaveBody, tiles: number): { core: SaveBody; world: WorldPart } => {
	const { land, extra, ...core } = body;
	return { core, world: { hash: hashWorld(land, extra), land, extra, tiles } };
};

/** Puts a stored save back together as the text the client imports (the client migrates and sanitizes it again). */
export const storedToText = (stored: StoredSave): string => {
	if (!stored.world) throw new Error('the map was not loaded');
	return sealWire({ v: stored.schema, t: stored.serverSavedAt, s: { ...stored.core, land: stored.world.land, extra: stored.world.extra } });
};

/**
 * Accepts a save from a client that says it was based on revision `baseRev` (0 = this account has no save yet).
 *   - the text must decode (checksum, schema, `sanitizeSave`), otherwise `invalid`
 *   - a stale `baseRev` is a `conflict`: the player picks a side in the hub, nothing is overwritten silently
 *   - the stored copy is rebuilt from the sanitized state, and rates and headline numbers are computed here
 *   - the spending check and the transition from the previous save are verified; each flag has a decision in `FLAG_POLICY` (flag or clamp; no flag refuses a save)
 *   - the map is only written when it changed; every ~30 min (by the clock) a full copy goes to the history
 *
 * Accepting a save (`POST /api/save`):
 *
 * 1. The user id comes from the session cookie only; the body is capped at 600,000 bytes (`SAVE_BODY_MAX`); at most one accepted save per 10 s per account ({@link MIN_SAVE_INTERVAL_MS}).
 * 2. The text must decode (checksum, schema, `sanitizeSave`). The stored copy is rebuilt from the sanitized state; rates and headline numbers are computed on the server (`summarize` in `cloudSave/summary.ts`).
 * 3. `baseRev` must equal the stored `rev` (compare-and-swap) or the answer is `conflict`.
 * 4. The server's inventory (bag, gear, pity, auto-sell) is stamped over the upload before anything is derived; it never comes from an upload (a rebirth wipes it once; the first save and a New Game get the starter kit).
 * 5. The checks of {@link verifyTransition} run, each producing a flag with a policy in {@link FLAG_POLICY}.
 *
 * History: a full copy goes to `save_history` every 30 minutes of the clock; 6 newest + 3 pinned per player (`HISTORY_EVERY_MS`, `HISTORY_KEEP`, `PINNED_KEEP`).
 * Test accounts: a save through a non-production server marks the account `test_account` (sticky); it is never ranked ({@link isNonProduction}).
 * The `trusted` stats row: the first save was a young game (<= 900 s of play) on a non-test account. A flag never changes it.
 *
 * @category Saves & Server/Accepting a save
 * @order 1
 */
export const acceptSave = async (
	repo: SaveRepo,
	userId: string,
	displayName: string,
	text: string,
	baseRev: number,
	nowMs: number,
	/** True when this server is not production (see environment.ts). The route decides; nothing from the request is involved. */
	nonProduction = false,
	/** The server's own record of the player (gems, spawn tickets, what it granted). Without it saves are checked as before; a ledger that cannot be read never blocks a save. */
	ledgers: LedgerRepo | null = null,
	/** The hero class of the account's profile row (the route reads it): it is stamped over the upload, because class passives pay on the server (IDL-70). Absent = the upload's own, as before. */
	playerClass?: PlayerClassId,
): Promise<SaveOutcome> => {
	const decoded = decodeSave(text);
	if (!decoded.ok) return { kind: 'invalid', reason: decoded.reason };
	let state = decoded.state;
	if (playerClass && PLAYER_CLASSES[playerClass]) state = { ...state, playerClass };

	const current = await repo.load(userId);
	if (current && current.rev !== baseRev) return { kind: 'conflict', rev: current.rev, serverSavedAt: current.serverSavedAt };
	if (!current && baseRev !== 0) return { kind: 'conflict', rev: 0, serverSavedAt: 0 };
	if (current && nowMs - current.serverSavedAt < MIN_SAVE_INTERVAL_MS) {
		return { kind: 'too_soon', retryAfterMs: MIN_SAVE_INTERVAL_MS - (nowMs - current.serverSavedAt) };
	}

	const previous: Snapshot | null = current ? { summary: current.summary, serverSavedAt: current.serverSavedAt } : null;

	/**
	 * The ledger knows what the server itself granted since the last save (income while away, chest and kill rewards), so a save may
	 * contain that on top of its income, and it holds the real gem balance: whatever the save claims is checked against it, then replaced.
	 */
	let ledger: Ledger | null = null;
	let ledgerUsable = false;
	if (ledgers) {
		try {
			ledger = await ledgers.load(userId);
			ledgerUsable = true;
		} catch {
			ledgerUsable = false;
		}
	}
	/**
	 * Embers and rebirths: a rebirth the server ran itself (`POST /api/rebirth`, recorded in the ledger's inventory) pays exactly the Embers it
	 * computed (IDL-102). One that did not go through it is bounded by what the previous save's castle and territory could have paid (IDL-166).
	 * Either way a save that holds more is clamped before anything is derived from it, and flagged `ember_jump`.
	 */
	const emberVerdict = settleEmbers(
		previous,
		{ rebirths: state.prestige.rebirths, legacyEarned: state.prestige.legacyEarned, playSeconds: state.playSeconds },
		ledger?.inv?.rebirth ?? null,
	);
	if (emberVerdict.clamped) state = { ...state, prestige: clampPrestige(state.prestige, emberVerdict) };
	// the free one-time grants and the shop generation are the stored save's, never the upload's
	const stampedPrestige = stampShopFromServer(state.prestige, current ? prestigeOfCore(current.core as unknown as Record<string, unknown>) : undefined);
	const shopStamped = stampedPrestige !== state.prestige;
	if (shopStamped) state = { ...state, prestige: stampedPrestige };
	const gemsClaimed = state.gems;
	/**
	 * The bag, the worn gear, the loot pity and the auto-sell filter are the ledger's, and **never come from an upload**: the stored copy carries the server's, whatever the upload held.
	 * The server's own are the ledger's, or (a ledger without them, or one that cannot be read) the stored save's. With neither (the first save, also after a New Game or a season reset), and for a
	 * New Game (the same run's play time going back to a young game, {@link VERIFY.freshStartSec}), they are the starter kit. Any other save whose play time went back (an older save restored)
	 * keeps what the server holds. Everything below (the summary, the checks, the stored copy) is worked out from the stamped state.
	 */
	const newGame = !!(current && state.prestige.rebirths === current.summary.rebirths && state.playSeconds < current.summary.playSeconds - 1);
	// A rebirth wipes the gear and the bag: the server's inventory starts again from the starter kit, whatever the upload carried
	const rebirthed = !!(current && !newGame && state.prestige.rebirths > current.summary.rebirths);
	// ... unless the server already did it when it ran the rebirth (`/api/rebirth`): the wipe happens once, and what was picked up since stays
	const serverWiped = ledger?.inv?.rebirth?.to === state.prestige.rebirths;
	const held = ledger?.inv ?? (current ? inventoryFromCore(current.core as unknown as Record<string, unknown>) : null);
	const inventory = !ledgers
		? null
		: !held || (newGame && state.playSeconds <= VERIFY.freshStartSec)
			? starterInventory((held?.ver ?? 0) + 1, state.playerClass)
			: rebirthed && !serverWiped
				? rebirthInventory(held, state.merchantUpgrades, state.prestige, state.playerClass)
				: held;
	if (inventory) state = stampInventory(state, inventory);
	/**
	 * The attribute points are the ledger's too: the upload's allocation is replaced by the ledger's before anything is derived (so rates, XP gain and Luck are worked out from the points the server holds). A rebirth or a New Game gives every point back (the
	 * allocation starts again). An account without a record yet is seeded from this save below (`attrsOut`), which keeps what it has.
	 */
	let attrsOut: Attrs | null = ledgerUsable ? (ledger?.attrs ?? null) : null;
	// the paragon points (docs/plan/paragon.md) are the ledger's as well: a New Game starts the record again, a rebirth keeps it, one above what the XP has earned goes back to unspent
	let paragonOut: Paragon | null = ledgerUsable && !newGame ? (ledger?.paragon ?? null) : null;
	// ... unless the player kept them through this very rebirth (the rebirth screen's choice, recorded when the server ran it): the allocation stays and the extra points are free
	const keptAttrs = rebirthed && !newGame && ledger?.inv?.rebirth?.to === state.prestige.rebirths && ledger.inv.rebirth.keepAttrs === true;
	if (ledgerUsable && attrsOut && (newGame || rebirthed) && !keptAttrs) attrsOut = clearedAttrs(attrsOut);
	if (ledgerUsable && attrsOut) state = stateWithAttrs(state, attrsOut, levelOfXp(state.resources.xp), state.prestige.rebirths);
	const grants = ledger ? subtractTotals(ledger.granted, ledger.grantedSeen) : undefined;
	/**
	 * The Idols (IDL-96): the account's Idol levels are the ledger's (`legacy.idols`). The save's claim is cut back to the trusted record plus one verified step ({@link settleIdols}) BEFORE anything is
	 * derived, so the XP allowance, the rates and every bonus the Idols pay are worked out from the settled levels, never from the claim. A New Game starts the record again. Without a usable ledger nothing can be
	 * verified: the claimed levels are kept in the stored save (nothing is lost) but pay no bonus.
	 */
	const trustedIdols = newGame ? {} : (ledger?.legacy.idols ?? {});
	const claimedIdolLevels = state.idolLevels;
	let settledIdols: Record<string, number> = state.idolLevels ?? {};
	// the summary of the game exactly as it was sent: the transition flags judge this one (a forged Idol level must still be seen after the settling cut it)
	const sent = BUILDINGS_FLAG.enabled ? summarize(state) : null;
	if (BUILDINGS_FLAG.enabled && ledgerUsable) {
		// the timer check only needs the buildings on the map, which the settling does not change
		const jumped = verifyTransition(previous, sent!, nowMs, grants, trustedIdols, gemBuildersOf(ledger?.gemShop.bought)).includes('timer_jump');
		// the same run as the previous save (a rebirth or a New Game starts the record again): an Idol that fell behind the record may catch up several levels at once, once the timer check above passed
		const sameRunSave = !!previous && !newGame && previous.summary.rebirths === state.prestige.rebirths;
		settledIdols = settleIdols(trustedIdols, state, jumped, sameRunSave);
		state = { ...state, idolLevels: settledIdols, tiles: clampIdolTiles(state.tiles, settledIdols) };
	} else if (BUILDINGS_FLAG.enabled) {
		state = { ...state, idolLevels: {} };
	}
	/**
	 * The biomes the account has met (IDL-87): the stored save's list is the trusted record (a New Game starts it again), added to by the map and kept through a rebirth that wiped the land. A claimed biome nothing explains is left out of
	 * the stored list and flagged `discovered_illegal` ({@link settleDiscovered}).
	 */
	const discoveryVerdict = settleDiscovered(
		newGame ? [] : readDiscovered(current?.core.discovered),
		readDiscovered(state.discovered),
		state.tiles,
		newGame ? [] : (previous?.summary.derived.deedWorld?.biomes ?? []),
		current ? [] : unlockedBy(state.prestige.rebirths), // a first upload has no map history: what its rebirth count unlocks is as much as it can have met
	);
	state = { ...state, discovered: discoveryVerdict.discovered };
	let summary = summarize(state);
	/**
	 * XP is the server's to bound: a save that holds more than the tiles bought, the time played and what the server paid can explain is
	 * clamped to what they explain (and its attribute points to the level that XP gives), and the stored copy, the level on the ranking
	 * and everything the server derives (rates, rewards) are computed from that
	 */
	const claimed = summary;
	const xpVerdict = settleXp(previous, claimed, nowMs, grants);
	if (xpVerdict.clamped) {
		state = {
			...state,
			resources: { ...state.resources, xp: xpVerdict.xp },
			level: calculateLevel(xpVerdict.xp),
			characterStats: reconcileCharacter(state.characterStats, xpVerdict.xp, state.prestige.rebirths),
		};
		summary = summarize(state);
	}
	if (ledgerUsable) {
		// the points the level has earned are the budget: an allocation above it (the XP was clamped lower) goes back to unspent; no record yet = seeded from this (already sanitized) save
		const level = levelOfXp(state.resources.xp);
		const rebirths = state.prestige.rebirths;
		const before = state.characterStats;
		attrsOut = attrsOut ? fitAttrs(attrsOut, level, rebirths) : attrsFromCore({ characterStats: before });
		state = stateWithAttrs(state, attrsOut, level, rebirths);
		if (state.characterStats.availablePoints !== before.availablePoints || ATTR_KEYS.some((key) => before[key] !== state.characterStats[key]))
			summary = summarize(state);
		if (paragonOut) {
			paragonOut = fitParagon(paragonOut, state.resources.xp, paragonBonusPoints(ledger?.stats.claimed ?? ledger?.stats.achievements ?? []));
			// the points the server holds are worked out into every number it derives (Luck, kill rewards, rates, the fight profile), never taken from the upload
			if (paragonSpent(paragonOut.spent) > 0) {
				state = { ...state, paragonSpent: paragonOut.spent };
				summary = summarize(state);
			}
		}
	}
	summary.derived.xpBase = xpVerdict.base;
	const flags = verifyTransition(
		previous,
		sent ?? claimed,
		nowMs,
		grants,
		ledger?.legacy.idols,
		ledgerUsable ? gemBuildersOf(ledger?.gemShop.bought) : 1,
		ledgerUsable ? gemCraftOf(ledger?.gemShop.bought).slots : 1,
	); // judged as the player sent it (the XP check flags a clamp)
	// a save may still hold the balance from before a gem purchase (it was on its way when the shop sold something): `spentSinceSave` is what the ledger allows above its own balance
	if (ledger && gemsClaimed > ledger.gems + ledger.gemShop.spentSinceSave) flags.push('gems_increase');
	if (emberVerdict.clamped) flags.push('ember_jump');
	if (discoveryVerdict.illegal.length > 0) flags.push('discovered_illegal');
	flags.push(...mapBiomeFlags(state.tiles, state.prestige.rebirths, newGame ? [] : (previous?.summary.derived.deedWorld?.biomes ?? [])));
	const worth = checkNetWorth(state, summary, ledger?.granted);
	if (worth.exceeds) flags.push('networth_exceeds');

	const legacyIdols = BUILDINGS_FLAG.enabled && ledgerUsable ? settledIdols : (ledger?.legacy.idols ?? {});
	const legacyChanged = !!ledger && !sameIdols(legacyIdols, ledger.legacy.idols);

	/**
	 * Trusted economy (IDL-167, IDL-168): land, buildings, castle and merchant levels worth more than the game could have paid are stored as claimed
	 * (the flag stays) but never paid: the merchant levels go back to the last trusted save's, and the rates and the castle the server pays from are that save's too.
	 * A castle or building timer that looks too fast (`castle_jump`, `timer_jump`) only leaves its flag: a browser left open or asleep, an auto-clicker or a late save trips it in normal play, and the cost of the levels is what `networth_exceeds` bounds.
	 */
	const trusted = worth.exceeds;
	if (trusted) {
		const baseline = sameRunAs(previous?.summary ?? null, summary) ? current : null;
		if (worth.exceeds && baseline)
			state = {
				...state,
				merchantUpgrades: restoreMerchantLevels(
					state.merchantUpgrades,
					baseline.core.merchantUpgrades as Record<string, number> | undefined,
					ledger?.stats.tradeSince.upgrades,
				),
			};
		const restored = summarize(state);
		restored.derived.xpBase = summary.derived.xpBase;
		summary = trustedEconomy(
			baseline?.summary ?? null,
			restored,
			worth.ratio,
			baseline ? Math.max(0, nowMs - baseline.serverSavedAt) / 1000 : 0,
			baseline?.serverSavedAt,
		);
	}
	// the deeds read the land and farm facts of the stored summary: a save whose land could not have been paid for does not get to raise them (the save before it keeps its facts).
	// Any other flag (a castle timer, XP, an older save) leaves the facts alone, or one such flag would freeze the land deeds for good
	if (flags.some((flag) => FORGED_LAND_FLAGS.has(flag))) summary.derived.deedWorld = current?.summary.derived.deedWorld;
	const newRun = !!(ledger && current && (summary.rebirths > current.summary.rebirths || flags.includes('playtime_regress')));

	// Starting over (New Game), or a browser re-basing its game over an account save that is further along (client `resolveConflict`) must not
	// push the old game out of the history: pin the save that is about to be replaced
	const replacesFurther = !!current && (flags.includes('playtime_regress') || losesProgress(current.summary, summary));
	if (current && replacesFurther) {
		const old = await repo.load(userId, { world: true });
		if (old?.world && old.rev === current.rev) await repo.pin(userId, old, PINNED_KEEP);
	}

	// The gem balance is the server's: a save can never raise it (a new ledger starts at the save's gems, but never above the starting gift)
	const gems = ledgerUsable ? (ledger ? ledger.gems : Math.max(0, Math.min(summary.gems, STARTING_GEMS))) : summary.gems;
	summary.gems = gems;
	const split = splitBody(packBody(BUILDINGS_FLAG.enabled && !ledgerUsable ? { ...state, idolLevels: claimedIdolLevels } : state), summary.tilesOwned);
	const core = storedCore(split.core, summary, ledgerUsable ? gems : null);
	const world = split.world;
	// A test account's findings are still recorded (they show the checks working); it is never ranked
	const testAccount = (current?.testAccount ?? false) || nonProduction;
	const freshStart = current ? current.freshStart : summary.playSeconds <= VERIFY.freshStartSec;

	const archive = !current || nowMs - current.lastArchiveAt >= HISTORY_EVERY_MS;

	const save: StoredSave = {
		rev: (current?.rev ?? 0) + 1,
		schema: SAVE_SCHEMA,
		core,
		worldHash: world.hash,
		summary,
		flags,
		auditRatio: Number.isFinite(worth.ratio) ? worth.ratio : 1e9,
		freshStart,
		testAccount,
		serverSavedAt: nowMs,
		createdAt: current?.createdAt ?? nowMs,
		lastArchiveAt: archive ? nowMs : (current?.lastArchiveAt ?? nowMs),
	};
	const worldChanged = !current || current.worldHash !== world.hash;
	const written = await repo.commit(userId, baseRev, save, worldChanged ? world : null, { displayName, trusted: !testAccount && freshStart });
	if (!written) {
		const latest = await repo.load(userId);
		return { kind: 'conflict', rev: latest?.rev ?? 0, serverSavedAt: latest?.serverSavedAt ?? 0 };
	}

	if (archive) await repo.archive(userId, { ...save, world }, HISTORY_KEEP);

	// A higher rebirth count: the run that just ended goes into the rebirth history, from the save before this one (a failure here never
	// loses the save: the history is a log, not the game)
	if (current && repo.recordRebirth) {
		const record = rebirthRecordOf(current.summary, summary, nowMs);
		if (record) await repo.recordRebirth(userId, record).catch(() => undefined);
	}

	if (ledgers && ledgerUsable) {
		try {
			// lifetime counters (IDL-69): tiles bought and income earned, counted from this accepted save; a first save or a new run only sets the baselines
			const counted = countSave(ledger?.stats ?? emptyStats(), {
				nowMs,
				playSeconds: summary.playSeconds,
				tilesOwned: summary.tilesOwned,
				rates: previous ? (previous.summary.rates as unknown as Record<string, number>) : null,
				newRun: newRun || !current,
				// only believable gold counts towards Hoarder: a save flagged for forged gold or land may claim gold nothing paid for
				gold: flags.some((flag) => FORGED_GOLD_FLAGS.has(flag)) ? undefined : summary.gold,
			});
			// trades the server made since the last save stay on the record until this save's stock accounts for them (an older browser's picture does not)
			counted.tradeSince = ledger ? settleTrades(ledger, current, split.core, nowMs / 1000, newRun || !current) : counted.tradeSince;
			// the attribute record, and the gem shop's allowance for a save that was on its way when something was bought (this save has been accepted: it is used up)
			const settledShop = { ...ledger?.gemShop, spentSinceSave: 0 } as Ledger['gemShop'];
			const attrsChanged = !!ledger && JSON.stringify(ledger.attrs) !== JSON.stringify(attrsOut);
			const paragonChanged = !!ledger && JSON.stringify(ledger.paragon ?? null) !== JSON.stringify(paragonOut);
			if (!ledger) {
				await ledgers.commit(userId, 0, { ...seedLedger(save, nowMs), ver: 1, stats: counted, legacy: { idols: legacyIdols } });
			} else if (!current) {
				// the first save of an account whose game was reset (a New Game, or a season reset): the timers start now, not at the reset,
				// so the time since the reset is neither "played" spawn time nor an absence; the bag and gear are the starter kit
				await ledgers.commit(userId, ledger.ver, {
					...ledger,
					ver: ledger.ver + 1,
					anchorAt: nowMs,
					bank: emptyBank(nowMs / 1000),
					ordChest: 0,
					ordKill: 0,
					grantedSeen: ledger.granted,
					lastKey: null,
					lastResult: null,
					combat: null,
					inv: inventory,
					stats: counted,
					legacy: { ...ledger.legacy, idols: legacyIdols },
					attrs: attrsOut,
					paragon: paragonOut,
					gemShop: settledShop,
				});
			} else if (newRun) {
				/**
				 * a rebirth or a new game: the map and its monsters start over, so do the tickets, and rolls start again from ordinal 1 in a new run
				 * (the player's combat starts over too: HP and mana come from the new game, no fight is open)
				 * (a rebirth wipes gear and bag, see `rebirthed`; a New Game starts from the starter kit)
				 */
				const next: Ledger = {
					...ledger,
					ver: ledger.ver + 1,
					runId: ledger.runId + 1,
					rebirths: summary.rebirths,
					anchorAt: nowMs,
					bank: emptyBank(nowMs / 1000),
					ordChest: 0,
					ordKill: 0,
					grantedSeen: ledger.granted,
					lastKey: null,
					lastResult: null,
					combat: null,
					inv: inventory,
					stats: counted,
					legacy: { ...ledger.legacy, idols: legacyIdols },
					attrs: attrsOut,
					paragon: paragonOut,
					gemShop: settledShop,
				};
				await ledgers.commit(userId, ledger.ver, next);
			} else if (
				(grants && Object.values(grants).some((amount) => amount > 0)) ||
				!ledger.inv ||
				legacyChanged ||
				attrsChanged ||
				paragonChanged ||
				ledger.rebirths < summary.rebirths ||
				ledger.gemShop.spentSinceSave > 0 ||
				JSON.stringify(counted.tradeSince) !== JSON.stringify(ledger.stats.tradeSince) ||
				counted.goldPeak > ledger.stats.goldPeak
			) {
				// the save knows what was granted so far; a ledger from before the inventory moved here takes the stored save's
				await ledgers.commit(userId, ledger.ver, {
					...ledger,
					ver: ledger.ver + 1,
					// the new-run branch above is the only other writer of this count and only fires when the stored save's count rises: a rebirth whose ledger write lost a race (or threw) would otherwise leave the ledger behind for good
					rebirths: Math.max(ledger.rebirths, summary.rebirths),
					grantedSeen: grantedSeenAfterSave(ledger, counted.tradeSince),
					inv: ledger.inv ?? inventory,
					stats: counted,
					legacy: { ...ledger.legacy, idols: legacyIdols },
					attrs: attrsOut,
					paragon: paragonOut,
					gemShop: settledShop,
				});
			} else if (statsDue(ledger.stats, nowMs)) {
				// nothing else to write: the counters are brought up to date at most every STATS_EVERY_MS
				await ledgers.commit(userId, ledger.ver, { ...ledger, ver: ledger.ver + 1, stats: counted });
			}
		} catch {
			// the save is stored; the next one brings the ledger up to date
		}
	}
	return {
		kind: 'ok',
		rev: save.rev,
		serverSavedAt: nowMs,
		flags,
		gems: ledgerUsable ? gems : undefined,
		xp: xpVerdict.clamped ? xpVerdict.xp : undefined,
		prestige: emberVerdict.clamped || shopStamped ? state.prestige : undefined,
		economy: trusted ? 'trusted' : undefined,
		replaced:
			replacesFurther && current
				? { fromRev: current.rev, level: current.summary.level, tilesOwned: current.summary.tilesOwned, playSeconds: current.summary.playSeconds }
				: undefined,
	};
};
