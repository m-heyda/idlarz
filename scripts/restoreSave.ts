/**
 * The pure part of `scripts/restore-save.ts`: puts a copy from `save_history` back as a player's live game, with the ledger to match. No database in here: the script feeds it rows, the tests feed it fixtures.
 */
import { SAVE_SCHEMA, decodeSave, packBody, sealWire } from '../src/lib/saveFormat';
import { upgradeBody } from '../src/lib/saveUpgrade';
import { splitBody, storedCore, type StoredSave, type WorldPart } from '../src/lib/cloudSave/pipeline';
import { summarize } from '../src/lib/cloudSave/summary';
import { checkNetWorth } from '../src/lib/cloudSave/netWorth';
import { emptyBank } from '../src/lib/offline/tickets';
import { inventoryFromCore, stampInventory } from '../src/lib/offline/inventory';
import { attrsFromCore } from '../src/lib/offline/attrs';
import { zeroTotals, type Ledger } from '../src/lib/offline/ledger';
import { standingIdols } from '../src/lib/idolEconomy';

/** One `save_history` row: `state` is the full body (core, `land` and `extra`) as `supabaseRepo.archive` stored it. */
export interface HistoryCopy {
	rev: number;
	schema: number;
	state: Record<string, unknown>;
}

export interface RestorePlan {
	save: StoredSave;
	world: WorldPart;
	ledger: Ledger;
	/** Gold the ledger records as granted so the restored stock passes the net-worth check (the New Game wiped the run's real grant totals); 0 when it passes without */
	grantedGold: number;
	/** The Idol levels written to `legacy.idols` */
	idols: Record<string, number>;
}

export type RestoreResult = { ok: true; plan: RestorePlan } | { ok: false; reason: string };

/**
 * Puts a history copy back as the live game: what an operator runs (`npm run restore-save`) when a player started over by mistake.
 *
 * @category Ops/Operator guides
 * @formula
 * body    = the copy, upgraded to SAVE_SCHEMA and read like a player's browser reads it (decodeSave); unreadable = nothing is written
 * bag     = the ledger's bag and gear (a New Game keeps neither in the save: the ledger's `inv` is the run's), else the copy's
 * Idols   = the copy's `idolLevels`, else the levels standing on its map; written to the ledger's `legacy.idols` (a New Game cleared them)
 * attrs   = the copy's allocation (`attrsFromCore`), free respec as the ledger had it; paragon = the copy's `paragonSpent`
 * ledger  = a new run on the restored game: next run id, timers and spawn tickets from now, the claim key and fight cleared;
 *           gems, pets, crafting, buffs and lifetime counters are kept. The run's grant totals were wiped by the New Game: the gold the
 *           restored stock needs to pass `checkNetWorth` is recorded as granted (and as seen), so the next saves are not flagged
 * save    = rev = live rev + 1 (an open browser gets a conflict, never overwrites it), saved now, xpBase = the copy's XP
 * Not restored: the rebirth log (`rebirth_history`, deleted by the New Game) and the gem shop record the New Game reset.
 */
export const planRestore = (copy: HistoryCopy, current: StoredSave | null, ledger: Ledger, nowMs: number): RestoreResult => {
	if (!Number.isInteger(copy.schema) || copy.schema > SAVE_SCHEMA)
		return { ok: false, reason: `the copy has schema ${copy.schema}, newer than this code (${SAVE_SCHEMA})` };
	const upgraded = upgradeBody(copy.state, copy.schema, SAVE_SCHEMA);
	if (!upgraded.ok) return { ok: false, reason: upgraded.reason };
	const decoded = decodeSave(sealWire({ v: SAVE_SCHEMA, t: 0, s: upgraded.body }));
	if (!decoded.ok) return { ok: false, reason: decoded.reason };
	let state = decoded.state;

	const inv = ledger.inv ?? inventoryFromCore(copy.state);
	state = stampInventory(state, inv);
	const idols = state.idolLevels ?? standingIdols(state.tiles);
	state = { ...state, idolLevels: idols };

	const summary = summarize(state);
	summary.derived.xpBase = summary.xp;
	summary.gems = ledger.gems;
	const split = splitBody(packBody(state), summary.tilesOwned);
	const core = storedCore(split.core, summary, ledger.gems);

	const worth = checkNetWorth(state, summary);
	const grantedGold = worth.exceeds ? Math.ceil((worth.required - worth.allowed) * 1.05) : 0;
	const granted = { ...zeroTotals(), gold: grantedGold };

	const save: StoredSave = {
		rev: (current?.rev ?? 0) + 1,
		schema: SAVE_SCHEMA,
		core,
		worldHash: split.world.hash,
		summary,
		flags: [],
		auditRatio: Number.isFinite(worth.ratio) ? Math.min(worth.ratio, 1) : 1,
		freshStart: current?.freshStart ?? false,
		testAccount: current?.testAccount ?? false,
		serverSavedAt: nowMs,
		createdAt: current?.createdAt ?? nowMs,
		lastArchiveAt: nowMs,
	};

	const restoredLedger: Ledger = {
		...ledger,
		ver: ledger.ver + 1,
		runId: ledger.runId + 1,
		rebirths: summary.rebirths,
		anchorAt: nowMs,
		bank: emptyBank(nowMs / 1000),
		ordChest: 0,
		ordKill: 0,
		granted,
		grantedSeen: granted,
		lastKey: null,
		lastResult: null,
		combat: null,
		inv: { ...inv, ver: inv.ver + 1 },
		legacy: { ...ledger.legacy, idols },
		attrs: { ...attrsFromCore(core), ver: (ledger.attrs?.ver ?? 0) + 1, freeUsed: ledger.attrs?.freeUsed ?? false },
		paragon: { ver: (ledger.paragon?.ver ?? 0) + 1, spent: state.paragonSpent ?? {}, freeUsed: ledger.paragon?.freeUsed ?? false },
	};
	return { ok: true, plan: { save, world: split.world, ledger: restoredLedger, grantedGold, idols } };
};
