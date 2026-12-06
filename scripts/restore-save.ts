/**
 * Restoring one player's game: `npm run restore-save` puts a copy from `save_history` back as their live game, for a player who started over by mistake (a New Game pins the game it replaces).
 * It talks to Supabase with the service role, so it is run by hand from a trusted machine, never from the app. Needs `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (environment or `.env.local`).
 *
 * Procedure: run it without `--rev` to list the player's history copies (newest first, pinned ones marked); pick the copy (usually the newest pinned one from before the New Game) and run the dry run
 * with `--rev`; ask the player to close every tab of the game; run with `--yes`. A JSON backup of the live save, map and ledger goes to `backups/restore-<timestamp>.json` (gitignored) first.
 * The player's browser drops its local copy of the started-over game at the next sign-in (the per-player reset marker is written) and loads the restored one.
 *
 * What comes back and what does not is in {@link planRestore}: the game, the bag and gear (the ledger kept them), the Idol levels, attributes and paragon points of the copy; gems, pets and crafting stay as the ledger has them.
 * The rebirth log and the gem shop record the New Game wiped are not rebuilt.
 *
 * @title Restore a player's save (restore-save)
 * @category Ops/Operator guides
 * @order 7
 * @see planRestore
 */
/**
 *   npm run restore-save -- --user <uuid>                       lists the history copies of the player
 *   npm run restore-save -- --user <uuid> --rev <n>             DRY RUN: what the restore would write, changes nothing
 *   npm run restore-save -- --user <uuid> --rev <n> --yes       really do it (a JSON backup is written first)
 *   --id <history row id>                                       picks one copy when two share the revision (a reset starts the count again)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { supabaseSaveRepo } from '../src/lib/cloudSave/supabaseRepo';
import { supabaseLedgerRepo } from '../src/lib/offline/supabaseLedger';
import { writePlayerReset } from '../src/lib/offline/season';
import { planRestore } from './restoreSave';

const args = process.argv.slice(2);
const value = (name: string) => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : undefined;
};
const userId = value('--user');
const rev = value('--rev') !== undefined ? Number(value('--rev')) : undefined;
const rowId = value('--id') !== undefined ? Number(value('--id')) : undefined;
const execute = args.includes('--yes');

for (const file of ['.env.local', '.env']) {
	try {
		process.loadEnvFile(resolve(process.cwd(), file));
	} catch {
		/* file missing: fine, the environment may already have the variables */
	}
}
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
	console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (environment or .env.local).');
	process.exit(1);
}
if (!userId) {
	console.error('Usage: npm run restore-save -- --user <uuid> [--rev <n> [--id <row id>]] [--yes]');
	process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const die = (message: string): never => {
	console.error(message);
	process.exit(1);
};

interface HistoryRow {
	id: number;
	rev: number;
	schema: number;
	server_saved_at: string;
	pinned: boolean;
	flags: string[] | null;
	state: Record<string, unknown>;
}

const headline = (state: Record<string, unknown>) => {
	const resources = (state.resources ?? {}) as Record<string, number>;
	const prestige = (state.prestige ?? {}) as Record<string, number>;
	return `played ${Math.round(Number(state.playSeconds ?? 0) / 3600)} h, rebirths ${prestige.rebirths ?? 0}, gold ${Number(resources.gold ?? 0).toExponential(2)}, xp ${Number(resources.xp ?? 0).toExponential(2)}`;
};

const main = async () => {
	const { data: profile } = await db.from('profiles').select('character_name').eq('id', userId).maybeSingle();
	const name = (profile?.character_name as string | undefined) ?? '?';
	console.log(`${execute ? 'RESTORE' : 'DRY RUN'} against ${url}\nplayer ${name} (${userId})\n`);

	const history = await db
		.from('save_history')
		.select('id, rev, schema, server_saved_at, pinned, flags, state')
		.eq('user_id', userId)
		.order('server_saved_at', { ascending: false });
	if (history.error) die(`read save_history: ${history.error.message}`);
	const rows = (history.data ?? []) as HistoryRow[];

	if (rev === undefined) {
		console.log(`${rows.length} history cop${rows.length === 1 ? 'y' : 'ies'}, newest first:`);
		for (const row of rows)
			console.log(
				`  id ${row.id}  rev ${row.rev}  ${row.server_saved_at}  ${row.pinned ? 'PINNED ' : '       '}${(row.flags ?? []).join(',').padEnd(20)} ${headline(row.state)}`,
			);
		console.log('\nPick one and run again with --rev <n> (dry run), then add --yes.');
		return;
	}

	const matching = rows.filter((row) => row.rev === rev && (rowId === undefined || row.id === rowId));
	if (matching.length === 0) die(`No history copy with rev ${rev}${rowId !== undefined ? ` and id ${rowId}` : ''}.`);
	if (matching.length > 1) die(`${matching.length} copies have rev ${rev} (ids ${matching.map((r) => r.id).join(', ')}): pick one with --id.`);
	const copy = matching[0];

	const saves = supabaseSaveRepo(db);
	const ledgers = supabaseLedgerRepo(db);
	const current = await saves.load(userId);
	const ledger = await ledgers.load(userId);
	if (!ledger) die('The player has no ledger row: nothing to restore against.');
	const nowMs = Date.now();
	const result = planRestore({ rev: copy.rev, schema: copy.schema, state: copy.state }, current, ledger!, nowMs);
	if (!result.ok) die(`The copy cannot be read: ${result.reason}. Nothing was written.`);
	const plan = result.ok ? result.plan : die('unreachable');

	const s = plan.save.summary;
	console.log(
		`live now:  rev ${current?.rev ?? '-'}  level ${current?.summary.level ?? '-'}  tiles ${current?.summary.tilesOwned ?? '-'}  rebirths ${current?.summary.rebirths ?? '-'}`,
	);
	console.log(`copy:      id ${copy.id}  rev ${copy.rev}  saved ${copy.server_saved_at}  ${headline(copy.state)}`);
	console.log(
		`restored:  rev ${plan.save.rev}  level ${s.level}  tiles ${s.tilesOwned}  castle ${s.castleLevel}  rebirths ${s.rebirths}  embers ${s.legacyPoints}  gold ${s.gold.toExponential(2)}  gems ${s.gems}`,
	);
	console.log(
		`ledger:    ver ${ledger!.ver} -> ${plan.ledger.ver}  run ${plan.ledger.runId}  bag ${plan.ledger.inv?.bag.filter(Boolean).length ?? 0} items  worn ${Object.keys(plan.ledger.inv?.equipment ?? {}).length}`,
	);
	console.log(
		`           Idols ${JSON.stringify(plan.idols)}  attributes ${JSON.stringify(plan.ledger.attrs?.alloc)}  paragon ${JSON.stringify(plan.ledger.paragon?.spent)}`,
	);
	if (plan.grantedGold > 0)
		console.log(`           ${plan.grantedGold.toExponential(2)} gold recorded as granted, so the restored stock passes the net-worth check`);
	console.log('Not restored: the rebirth log (Rebirths tab) and the gem shop record the New Game wiped.');

	if (!execute) {
		console.log('\nNothing changed. Ask the player to close the game, then re-run with --yes.');
		return;
	}

	const backupOf = async (table: string) => {
		const { data, error } = await db.from(table).select('*').eq('user_id', userId);
		if (error) die(`backup ${table}: ${error.message}`);
		return data;
	};
	const dump = { player_saves: await backupOf('player_saves'), player_worlds: await backupOf('player_worlds'), player_ledger: await backupOf('player_ledger') };
	mkdirSync(resolve(process.cwd(), 'backups'), { recursive: true });
	const file = resolve(process.cwd(), 'backups', `restore-${new Date(nowMs).toISOString().replace(/[:.]/g, '-')}.json`);
	writeFileSync(file, JSON.stringify(dump));
	console.log(`\nBackup written: ${file}`);

	const savedOk = await saves.commit(userId!, current?.rev ?? 0, plan.save, plan.world, {
		displayName: name,
		trusted: !plan.save.testAccount && plan.save.freshStart,
	});
	if (!savedOk) die('The live save changed while this ran (the player is still playing?): nothing was written. Close the game and run again.');
	const ledgerOk = await ledgers.commit(userId!, ledger!.ver, plan.ledger);
	if (!ledgerOk)
		die('The save was restored but the ledger changed meanwhile: run the same command again (it restores over the restored save, which is harmless).');
	await writePlayerReset(db, userId!, nowMs - 1);

	const check = await saves.load(userId!, { world: true });
	if (!check) return die('CHECK FAILED: no live save after the restore.');
	if (!check || check.rev !== plan.save.rev || check.summary.playSeconds !== s.playSeconds) die('CHECK FAILED: the live save is not the restored one.');
	console.log(
		`Restored. Live save rev ${check.rev}, level ${check.summary.level}, ${check.summary.tilesOwned} tiles; the map matches. The player can sign in again.`,
	);
};

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
