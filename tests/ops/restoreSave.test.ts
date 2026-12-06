// The pure part of `npm run restore-save` (scripts/restoreSave.ts): a history copy put back over a New Game, then the browser's next save through the real pipeline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { planRestore } from '../../scripts/restoreSave';
import { acceptSave, splitBody, storedToText } from '../../src/lib/cloudSave/pipeline';
import { SAVE_SCHEMA, decodeSave, packBody } from '../../src/lib/saveFormat';
import { summarize } from '../../src/lib/cloudSave/summary';
import { inventoryFromCore } from '../../src/lib/offline/inventory';
import { newLedger, resetLedger } from '../../src/lib/offline/ledger';
import { memoryRepo, T0 } from '../audit/cheats';
import { memoryLedgers } from '../builders';

const USER = 'u1';
const fixture = (name: string) => {
	const decoded = decodeSave((JSON.parse(readFileSync(resolve(__dirname, '../fixtures/saves', name), 'utf-8')) as { text: string }).text);
	assert.ok(decoded.ok);
	return decoded.ok ? decoded.state : (null as never);
};

/** The account after "Start over": the old game pinned in the history, a level-1 game live, the ledger reset (bag kept by the run's inventory). */
const startedOver = () => {
	const old = fixture('save-v7-rebirthed.json');
	const oldSplit = splitBody(packBody(old), summarize(old).tilesOwned);
	const copy = { rev: 40, schema: SAVE_SCHEMA, state: { ...oldSplit.core, land: oldSplit.world.land, extra: oldSplit.world.extra } };

	const fresh = fixture('save-v7-new-game.json');
	const freshSummary = summarize(fresh);
	const freshSplit = splitBody(packBody(fresh), freshSummary.tilesOwned);
	const { repo, rows } = memoryRepo();
	rows.set(USER, {
		rev: 46,
		schema: SAVE_SCHEMA,
		core: freshSplit.core,
		worldHash: freshSplit.world.hash,
		world: freshSplit.world,
		summary: freshSummary,
		flags: [],
		auditRatio: 0,
		freshStart: true,
		testAccount: false,
		serverSavedAt: T0,
		createdAt: T0 - 86_400_000,
		lastArchiveAt: T0,
	});
	const ledger = {
		...resetLedger({ ...newLedger(T0 - 86_400_000), ver: 300, runId: 10, gems: 5961 }, T0),
		inv: { ...inventoryFromCore(oldSplit.core), ver: 9 },
	};
	const { ledgers, ledgerRepo } = memoryLedgers();
	ledgers.set(USER, ledger);
	return { copy, old, repo, rows, ledger, ledgers, ledgerRepo };
};

test('a history copy comes back as the live game: its progress, the kept gems and bag, a newer revision and run', () => {
	const { copy, old, rows, ledger } = startedOver();
	const result = planRestore(copy, rows.get(USER)!, ledger, T0 + 60_000);
	assert.ok(result.ok, result.ok ? '' : result.reason);
	if (!result.ok) return;
	const { save, ledger: next } = result.plan;
	const want = summarize(old);
	assert.equal(save.rev, 47, 'one above the live revision: an open browser gets a conflict');
	assert.equal(save.summary.playSeconds, want.playSeconds);
	assert.equal(save.summary.tilesOwned, want.tilesOwned);
	assert.equal(save.summary.rebirths, want.rebirths);
	assert.equal(save.summary.gems, 5961, 'the ledger gems win');
	assert.equal(save.core.gems, 5961);
	assert.deepEqual(save.core.bag, ledger.inv!.bag.slice(0, (save.core.bag as unknown[]).length));
	assert.equal(next.ver, ledger.ver + 1);
	assert.equal(next.runId, ledger.runId + 1);
	assert.equal(next.rebirths, want.rebirths);
	assert.equal(next.gems, 5961);
	assert.equal(next.lastKey, null);
	assert.deepEqual(next.granted, next.grantedSeen, 'nothing new to claim');
});

test('the browser that loads the restored game saves again without a flag', async () => {
	const { copy, repo, rows, ledger, ledgers, ledgerRepo } = startedOver();
	const at = T0 + 60_000;
	const result = planRestore(copy, rows.get(USER)!, ledger, at);
	assert.ok(result.ok);
	if (!result.ok) return;
	assert.equal(await repo.commit(USER, 46, result.plan.save, result.plan.world, { displayName: 'x', trusted: false }), true);
	rows.set(USER, { ...result.plan.save, world: result.plan.world });
	assert.equal(await ledgerRepo.commit(USER, ledger.ver, result.plan.ledger), true);

	const loaded = (await repo.load(USER))!;
	const text = storedToText(loaded);
	const outcome = await acceptSave(repo, USER, 'x', text, loaded.rev, at + 30_000, false, ledgerRepo);
	assert.equal(outcome.kind, 'ok', JSON.stringify(outcome));
	if (outcome.kind !== 'ok') return;
	assert.deepEqual(outcome.flags, []);
	assert.equal(outcome.gems, 5961);
	assert.equal(ledgers.get(USER)!.gems, 5961);
});

test('a copy newer than this code is refused, nothing to write', () => {
	const { copy, rows, ledger } = startedOver();
	const result = planRestore({ ...copy, schema: SAVE_SCHEMA + 1 }, rows.get(USER)!, ledger, T0);
	assert.equal(result.ok, false);
});
