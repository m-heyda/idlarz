import test from 'node:test';
import assert from 'node:assert/strict';
import { api, growTo, store } from '../helpers';
import { memoryLedgers } from '../builders';
import { pickPersisted, type PersistedGame } from '../../src/lib/sanitizeSave';
import { encodeSave } from '../../src/lib/saveFormat';
import { acceptSave, type SaveRepo, type StoredSave, type WorldPart } from '../../src/lib/cloudSave/pipeline';
import type { ServiceDeps } from '../../src/lib/offline/service';
import { skillsStep, syncTickets, type Online } from '../../src/lib/offline/online';
import { parseSkillsBody, type SkillsReport } from '../../src/lib/offline/skillsTypes';

// IDL-420: the Skills tab's requests over the wire. The server judges the loadout and the unlock; the skillbook rides on every online answer.

const T0 = 1_800_000_000_000;

const memory = () => {
	const rows = new Map<string, StoredSave>();
	const worlds = new Map<string, WorldPart>();
	const saves: SaveRepo = {
		load: async (id, options) => {
			const row = rows.get(id);
			if (!row) return null;
			const plain = { ...row, summary: { ...row.summary, derived: { ...row.summary.derived, deedWorld: undefined } } };
			return options?.world ? { ...plain, world: worlds.get(id) } : plain;
		},
		commit: async (id, baseRev, save, world) => {
			const current = rows.get(id);
			if (baseRev === 0 ? !!current : current?.rev !== baseRev) return false;
			rows.set(id, save);
			if (world) worlds.set(id, world);
			return true;
		},
		archive: async () => undefined,
		pin: async () => undefined,
	};
	const { ledgers, ledgerRepo } = memoryLedgers();
	const mirrored: { userId: string; ids: string[] }[] = [];
	const deps: ServiceDeps = {
		saves,
		ledgers: ledgerRepo,
		secret: 'test-secret-test-secret',
		achievements: {
			record: async (userId, recorded) => {
				mirrored.push({ userId, ids: [...recorded] });
			},
		},
	};
	return { saves, ledgerRepo, ledgers, deps, mirrored };
};

type WithSkills<T> = T & { skills?: SkillsReport };
const ok = <T>(out: Online<T>): T => {
	assert.equal(out.kind, 'ok', JSON.stringify(out));
	return (out as { kind: 'ok'; value: T }).value;
};

/** A player far above every skill's level, so what is judged is the request and not the character level */
const strong = async () => {
	const m = memory();
	api().resetGame();
	growTo(8);
	store.setState({ playSeconds: 1000, resources: { ...api().resources, gold: 100, xp: 1e12 } } as never);
	const state: PersistedGame = structuredClone(pickPersisted(api()));
	await acceptSave(m.saves, 'u1', 'Zoe', encodeSave(state), 0, T0, false, m.ledgerRepo);
	// the save check keeps the XP a player can have earned in the time played, so the level is put in the stored row directly
	const row = (await m.saves.load('u1'))!;
	assert.ok(
		await m.saves.commit(
			'u1',
			row.rev,
			{ ...row, core: { ...row.core, resources: { ...(row.core.resources as object), xp: 1e12 } } as typeof row.core },
			null,
			{ displayName: 'Zoe', trusted: false },
		),
	);
	return m;
};
const give = (m: ReturnType<typeof memory>, stock: Record<string, number>) => {
	const ledger = m.ledgers.get('u1')!;
	m.ledgers.set('u1', { ...ledger, craft: { ...ledger.craft, stock: { ...ledger.craft.stock, ...stock } } });
};

test('every online answer carries the skillbook: the default loadout, Auto on, and only the cores the bag holds', async () => {
	const m = await strong();
	const first = ok(await syncTickets(m.deps, 'u1', T0 + 1000)) as WithSkills<unknown>;
	assert.deepEqual(first.skills?.slots.slice(0, 2), ['heal', 'stun']);
	assert.deepEqual(first.skills?.auto, [true, true, true]);
	assert.deepEqual(first.skills?.cores, {});
	give(m, { ing_skill_fire_2: 2, ing_skill_fire_1: 5 });
	const later = ok(await syncTickets(m.deps, 'u1', T0 + 2000)) as WithSkills<unknown>;
	assert.deepEqual(later.skills?.cores, { ing_skill_fire_2: 2 }, 'a fragment is not a core');
});

test('a loadout request is judged: a skill that is not unlocked or sits twice is refused, a good one is kept, and a repeat is the same answer', async () => {
	const m = await strong();
	ok(await syncTickets(m.deps, 'u1', T0 + 1000));
	const locked = ok(await skillsStep(m.deps, 'u1', 'skills-key-0001', { action: 'loadout', slots: ['flame_hand', null, null] }, T0 + 2000));
	assert.equal(locked.ok, false);
	assert.equal(locked.reason, 'locked');
	assert.ok(locked.message);
	const twice = ok(await skillsStep(m.deps, 'u1', 'skills-key-0002', { action: 'loadout', slots: ['heal', 'heal', null] }, T0 + 3000));
	assert.equal(twice.reason, 'duplicate');
	const good = ok(
		await skillsStep(m.deps, 'u1', 'skills-key-0003', { action: 'loadout', slots: ['stun', 'heal', null], auto: [true, false, true] }, T0 + 4000),
	);
	assert.equal(good.ok, true);
	assert.deepEqual(good.skills?.slots.slice(0, 2), ['stun', 'heal']);
	assert.deepEqual(good.skills?.auto, [true, false, true]);
	assert.deepEqual(m.ledgers.get('u1')!.stats.skillbook.loadout?.slice(0, 2), ['stun', 'heal']);
	const replay = ok(
		await skillsStep(m.deps, 'u1', 'skills-key-0003', { action: 'loadout', slots: ['stun', 'heal', null], auto: [true, false, true] }, T0 + 4001),
	);
	assert.deepEqual(replay, good);
});

test('an unlock spends one tier 2 core of the skill school, once; without one it is refused', async () => {
	const m = await strong();
	ok(await syncTickets(m.deps, 'u1', T0 + 1000));
	const none = ok(await skillsStep(m.deps, 'u1', 'skills-key-0011', { action: 'unlock', id: 'flame_hand' }, T0 + 2000));
	assert.equal(none.reason, 'no_core');
	give(m, { ing_skill_fire_2: 1, ing_skill_poison_2: 1 });
	const wrongSchool = ok(await skillsStep(m.deps, 'u1', 'skills-key-0012', { action: 'unlock', id: 'comet' }, T0 + 3000));
	assert.equal(wrongSchool.ok, true, 'Comet is a Fire skill, so the fire core opens it');
	assert.deepEqual(wrongSchool.skills?.unlocked, ['comet']);
	assert.deepEqual(wrongSchool.skills?.cores, { ing_skill_poison_2: 1 }, 'the fire core is spent, the poison one stays');
	const again = ok(await skillsStep(m.deps, 'u1', 'skills-key-0013', { action: 'unlock', id: 'comet' }, T0 + 4000));
	assert.equal(again.reason, 'already');
	const classSkill = ok(await skillsStep(m.deps, 'u1', 'skills-key-0014', { action: 'unlock', id: 'whirlwind' }, T0 + 5000));
	assert.equal(classSkill.reason, 'not_needed');
	const noKey = await skillsStep(m.deps, 'u1', null, { action: 'sync' }, T0 + 6000);
	assert.equal(ok(noKey).ok, true, 'sync needs no key');
});

test('the request body is checked: at most three slots of known skills, booleans for Auto', () => {
	assert.deepEqual(parseSkillsBody({ action: 'sync' }), { action: 'sync' });
	assert.deepEqual(parseSkillsBody({ action: 'unlock', id: 'comet' }), { action: 'unlock', id: 'comet' });
	assert.equal(parseSkillsBody({ action: 'unlock', id: 'nope' }), null);
	assert.deepEqual(parseSkillsBody({ action: 'loadout', slots: ['heal', null] }), { action: 'loadout', slots: ['heal', null] });
	assert.equal(parseSkillsBody({ action: 'loadout', slots: ['heal', 'x'] }), null);
	assert.equal(parseSkillsBody({ action: 'loadout', slots: [null, null, null, null] }), null);
	assert.equal(parseSkillsBody({ action: 'loadout', slots: [], auto: ['yes'] }), null);
	assert.equal(parseSkillsBody({ action: 'nope' }), null);
});

test('an Auto-only request switches slots and nothing else (it never looks at a fight, so the hotbar can use it mid-fight)', async () => {
	const m = await strong();
	ok(await syncTickets(m.deps, 'u1', T0 + 1000));
	const set = ok(await skillsStep(m.deps, 'u1', 'skills-key-0021', { action: 'loadout', slots: ['stun', 'heal', null] }, T0 + 2000));
	assert.equal(set.ok, true);
	const out = ok(await skillsStep(m.deps, 'u1', 'skills-key-0022', { action: 'auto', auto: [false, true, false] }, T0 + 3000));
	assert.equal(out.ok, true);
	const book = m.ledgers.get('u1')!.stats.skillbook;
	assert.deepEqual(book.auto, [false, true, false]);
	assert.deepEqual(book.loadout?.slice(0, 2), ['stun', 'heal'], 'the loadout is untouched');
	assert.deepEqual(parseSkillsBody({ action: 'auto', auto: [true, false] }), { action: 'auto', auto: [true, false] });
	assert.equal(parseSkillsBody({ action: 'auto', auto: ['on'] }), null);
	assert.equal(parseSkillsBody({ action: 'auto' }), null);
});
