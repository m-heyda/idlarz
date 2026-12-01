import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SKILLS } from '../../src/catalog/skills';
import {
	GRANDFATHERED_SKILLS,
	ROSTER_IDS,
	SKILL_LEVEL_XP,
	SKILL_MAX_LEVEL,
	SKILL_ROSTER,
	SKILL_XP,
	SKILL_XP_CAP,
	skillAtLevel,
	skillLevelOfXp,
	skillXpCeiling,
	skillSlotsAt,
} from '../../src/catalog/skillRoster';
import { PLAYER_CLASSES } from '../../src/config/playerClasses';
import { countSave, emptyStats, isEmptyStats, readStats, statsToJson } from '../../src/lib/offline/stats';
import {
	addSkillXp,
	autoOf,
	emptySkillbook,
	isEmptySkillbook,
	loadoutOf,
	readSkillbook,
	setLoadout,
	skillLevel,
	skillStage,
	skillbookToJson,
	unlockCoreKey,
	unlockSkill,
} from '../../src/lib/offline/skillbook';

// IDL-415: the Skills v2 data model. Levels follow from XP and never pass 10, an old row reads as Heal and Stun in slots 1 and 2, the loadout is judged by the server, and none of it is lost on a rebirth.

test('the roster has eleven skills, and Heal and Stun keep the numbers they have today at level 1', () => {
	assert.equal(ROSTER_IDS.length, 11);
	assert.equal(Object.values(SKILL_ROSTER).filter((s) => s.kind === 'class').length, 4);
	for (const cls of Object.keys(PLAYER_CLASSES)) assert.equal(Object.values(SKILL_ROSTER).filter((s) => s.playerClass === cls).length, 1, cls);
	const heal = skillAtLevel('heal', 1);
	assert.deepEqual([heal.power, heal.cooldownSec, heal.manaCost], [SKILLS.heal.healFraction, SKILLS.heal.cooldownSec, SKILLS.heal.manaCost]);
	const stun = skillAtLevel('stun', 1);
	assert.deepEqual([stun.power, stun.cooldownSec, stun.manaCost], [SKILLS.stun.stunSec, SKILLS.stun.cooldownSec, SKILLS.stun.manaCost]);
	assert.deepEqual([SKILL_ROSTER.heal.unlockLevel, SKILL_ROSTER.stun.unlockLevel], [SKILLS.heal.unlockLevel, SKILLS.stun.unlockLevel]);
});

test('a skill gets stronger, quicker and dearer with its level, the cooldown never under half, and the level is held to 1 to 10', () => {
	for (const id of ROSTER_IDS) {
		const one = skillAtLevel(id, 1);
		const ten = skillAtLevel(id, 10);
		assert.ok(ten.power > one.power && ten.cooldownSec < one.cooldownSec && ten.manaCost > one.manaCost, id);
		assert.ok(ten.cooldownSec >= one.cooldownSec * 0.5, id);
		assert.deepEqual(skillAtLevel(id, 99), ten);
		assert.deepEqual(skillAtLevel(id, -3), one);
	}
});

test('the level follows the XP: 1 at nothing, 10 at the cap and never above it, a bad number reads as level 1', () => {
	assert.deepEqual(
		[0, SKILL_LEVEL_XP[1] - 1, SKILL_LEVEL_XP[1], SKILL_LEVEL_XP[2] - 1, SKILL_LEVEL_XP[2], SKILL_XP_CAP, SKILL_XP_CAP * 50].map(skillLevelOfXp),
		[1, 1, 2, 2, 3, SKILL_MAX_LEVEL, SKILL_MAX_LEVEL],
	);
	assert.deepEqual([NaN, -5, Infinity].map(skillLevelOfXp), [1, 1, 1]);
	assert.equal(SKILL_LEVEL_XP.length, SKILL_MAX_LEVEL);
	assert.ok(
		SKILL_LEVEL_XP.every((xp, i) => i === 0 || xp > SKILL_LEVEL_XP[i - 1]),
		'the thresholds climb',
	);
});

test('the slots open at character levels 5, 10 and 30', () => {
	assert.deepEqual([1, 4, 5, 9, 10, 29, 30, 99].map(skillSlotsAt), [0, 0, 1, 1, 2, 2, 3, 3]);
});

test('an old row reads as the old game: Heal then Stun, level 1, Auto on, nothing unlocked', () => {
	const book = readSkillbook(undefined);
	assert.deepEqual(book, emptySkillbook());
	assert.equal(isEmptySkillbook(book), true);
	assert.deepEqual(loadoutOf(book, 5, 'warrior'), ['heal', null, null]);
	assert.deepEqual(loadoutOf(book, 10, 'mage'), ['heal', 'stun', null]);
	assert.deepEqual(loadoutOf(book, 30, 'mage'), ['heal', 'stun', null]);
	assert.deepEqual(autoOf(book), [true, true, true]);
	assert.equal(skillLevel(book, 'heal'), 1);
	assert.deepEqual(loadoutOf(book, 1, 'warrior'), [null, null, null], 'before level 5 there is no slot');
});

test('the reader is tolerant: unknown skills and bad numbers are dropped, XP is cut to the cap, a stage to what the level allows', () => {
	const book = readSkillbook({
		xp: { heal: 1e9, stun: 'x', nonsense: 50, comet: -4, poison: 100 },
		stage: { heal: 2, poison: 2, flame_hand: 1, nonsense: 1 },
		unlocked: ['comet', 'comet', 'nonsense', 7],
		loadout: ['heal', 'nonsense', 'poison', 'comet'],
		auto: [false, 'yes'],
	});
	assert.deepEqual(book.xp, { heal: SKILL_XP_CAP, poison: 100 });
	assert.deepEqual(book.stage, { heal: 2 }, 'poison is level 2 (no stage), flame_hand has no XP');
	assert.deepEqual(book.unlocked, ['comet']);
	assert.deepEqual(book.loadout, ['heal', null, 'poison']);
	assert.deepEqual(book.auto, [false, true, true]);
	for (const junk of [null, 5, 'x', [], { loadout: 'heal' }, { xp: [1] }]) assert.deepEqual(readSkillbook(junk), emptySkillbook(), JSON.stringify(junk));
});

test('the stored form leaves out what is empty and reads back the same', () => {
	assert.deepEqual(skillbookToJson(emptySkillbook()), {});
	const book = {
		...emptySkillbook(),
		xp: { stun: SKILL_LEVEL_XP[3] },
		stage: { stun: 1 },
		unlocked: ['comet'],
		loadout: ['stun', null, null],
		auto: [true, false, true],
	};
	assert.deepEqual(readSkillbook(skillbookToJson(book)), book);
});

test('the stats row keeps the skillbook out while it is empty (an old row stays byte for byte) and reads it back', () => {
	const stats = emptyStats();
	assert.equal('skillbook' in statsToJson(stats), false);
	assert.equal(isEmptyStats(stats), true);
	const full = { ...stats, skillbook: addSkillXp(stats.skillbook, 'heal', 150) };
	assert.equal(isEmptyStats(full), false);
	assert.deepEqual(readStats(statsToJson(full)).skillbook.xp, { heal: 150 });
	assert.deepEqual(readStats({ kills: {} }).skillbook, emptySkillbook());
});

test('skill XP is only added to a known skill, only when positive, and never above the cap', () => {
	let book = emptySkillbook();
	assert.equal(addSkillXp(book, 'nonsense', 10), book);
	assert.equal(addSkillXp(book, 'heal', 0), book);
	assert.equal(addSkillXp(book, 'heal', NaN), book);
	assert.equal(addSkillXp(book, 'heal', 12.9).xp.heal, 12, 'whole XP only');
	// after the last breakthrough a skill fills up to level 10 and no further
	book = { ...emptySkillbook(), stage: { heal: 2 } };
	book = addSkillXp(addSkillXp(book, 'heal', SKILL_XP_CAP), 'heal', SKILL_XP_CAP);
	assert.equal(book.xp.heal, SKILL_XP_CAP);
	assert.equal(skillLevel(book, 'heal'), SKILL_MAX_LEVEL);
	assert.equal(addSkillXp(book, 'heal', 1), book, 'at the cap nothing changes');
	assert.equal(skillStage(book, 'heal'), 2);
	assert.equal(skillStage({ ...emptySkillbook(), stage: { heal: 2 } }, 'heal'), 0, 'a stage above what the level allows reads as 0');
});

test('the loadout: only outside a fight, only usable skills, no duplicates, only open slots; free, and XP is never touched', () => {
	const ctx = { heroLevel: 30, playerClass: 'mage', inFight: false };
	const book = { ...emptySkillbook(), xp: { heal: SKILL_LEVEL_XP[1] }, unlocked: ['comet'] };
	const ok = setLoadout(book, ['void_meteor', 'heal', null], [true, false, true], ctx);
	assert.ok(ok.ok);
	if (!ok.ok) return;
	assert.deepEqual(ok.book.loadout, ['void_meteor', 'heal', null]);
	assert.deepEqual(autoOf(ok.book), [true, false, true]);
	assert.deepEqual(ok.book.xp, book.xp, 'levels are kept');
	assert.deepEqual(loadoutOf(ok.book, 30, 'mage'), ['void_meteor', 'heal', null]);
	assert.deepEqual(setLoadout(book, ['heal'], null, { ...ctx, inFight: true }), { ok: false, reason: 'in_fight' });
	assert.deepEqual(setLoadout(book, ['nonsense'], null, ctx), { ok: false, reason: 'unknown' });
	assert.deepEqual(setLoadout(book, ['heal', 'heal'], null, ctx), { ok: false, reason: 'duplicate' });
	assert.deepEqual(setLoadout(book, ['poison'], null, ctx), { ok: false, reason: 'locked' }, 'not unlocked');
	assert.deepEqual(setLoadout(book, ['comet'], null, { ...ctx, heroLevel: 30 }), { ok: false, reason: 'locked' }, 'unlocked but the level (40) is not reached');
	assert.deepEqual(setLoadout(book, ['whirlwind'], null, ctx), { ok: false, reason: 'locked' }, 'the skill of another class');
	assert.deepEqual(setLoadout(book, ['heal', 'stun', 'void_meteor', 'heal'], null, ctx), { ok: false, reason: 'slots' }, 'four entries');
	assert.deepEqual(setLoadout(book, [null, null, 'heal'], null, { ...ctx, heroLevel: 12 }), { ok: false, reason: 'slots' }, 'slot 3 opens at 30');
});

test('changing class keeps every level: the old class skill reads as empty and returns with the class', () => {
	const book = { ...emptySkillbook(), xp: { whirlwind: SKILL_LEVEL_XP[4] }, loadout: ['whirlwind', 'heal', null] as (string | null)[] };
	assert.deepEqual(loadoutOf(book, 30, 'warrior'), ['whirlwind', 'heal', null]);
	assert.deepEqual(loadoutOf(book, 30, 'mage'), [null, 'heal', null]);
	assert.equal(skillLevel(book, 'whirlwind'), 5);
	assert.deepEqual(loadoutOf(book, 30, 'warrior'), ['whirlwind', 'heal', null]);
});

test('unlocking a shared skill takes the character level and one tier 2 core of its school, and spends it', () => {
	const book = emptySkillbook();
	const core = unlockCoreKey('flame_hand');
	assert.equal(core, 'ing_skill_fire_2');
	assert.deepEqual(unlockSkill(book, { [core]: 1 }, 'flame_hand', 24), { ok: false, reason: 'level' });
	assert.deepEqual(unlockSkill(book, {}, 'flame_hand', 25), { ok: false, reason: 'no_core' });
	assert.deepEqual(
		unlockSkill(book, { ing_skill_fire_3: 5, ing_skill_fire_1: 40, ing_skill_poison_2: 3 }, 'flame_hand', 25),
		{ ok: false, reason: 'no_core' },
		'no substitution',
	);
	const done = unlockSkill(book, { [core]: 2, other: 1 }, 'flame_hand', 25);
	assert.ok(done.ok);
	if (!done.ok) return;
	assert.deepEqual(done.book.unlocked, ['flame_hand']);
	assert.deepEqual(done.stock, { [core]: 1, other: 1 });
	assert.deepEqual(unlockSkill(done.book, done.stock, 'flame_hand', 25), { ok: false, reason: 'already' });
	assert.deepEqual(unlockSkill(book, { [core]: 1 }, 'whirlwind', 30), { ok: false, reason: 'not_needed' }, 'a class skill needs nothing');
	for (const id of GRANDFATHERED_SKILLS) assert.deepEqual(unlockSkill(book, { [core]: 1 }, id, 50), { ok: false, reason: 'not_needed' });
	assert.deepEqual(unlockSkill(book, {}, 'nonsense', 50), { ok: false, reason: 'unknown' });
	assert.deepEqual(unlockSkill(book, { [core]: 1 }, 'starburst', 45), { ok: false, reason: 'no_core' }, 'a fire core is not an arcane one');
	const last = unlockSkill(book, { [core]: 1 }, 'flame_hand', 25);
	assert.ok(last.ok && !(core in last.stock), 'the last core leaves the bag');
});

test('the skillbook survives a rebirth: the lifetime stats carry over into the new run untouched', () => {
	const stats = {
		...emptyStats(),
		at: 1,
		skillbook: addSkillXp({ ...emptySkillbook(), unlocked: ['comet'], loadout: ['stun', null, null] }, 'stun', SKILL_LEVEL_XP[3]),
	};
	const next = countSave(stats, { nowMs: 5_000, playSeconds: 10, tilesOwned: 4, gold: 0, rates: null, newRun: true });
	assert.deepEqual(next.skillbook, stats.skillbook);
	assert.equal(skillLevel(next.skillbook, 'stun'), 4);
});

test('XP stops filling at a breakthrough level until the breakthrough is paid (levels 4 and 8), and the bar is then full', () => {
	let book = addSkillXp(emptySkillbook(), 'comet', SKILL_XP_CAP);
	assert.equal(skillLevel(book, 'comet'), 4, 'stage 0 holds a skill at level 4');
	assert.equal(book.xp.comet, skillXpCeiling(0));
	assert.equal(addSkillXp(book, 'comet', 500), book, 'a full bar takes nothing more');
	book = addSkillXp({ ...book, stage: { comet: 1 } }, 'comet', SKILL_XP_CAP);
	assert.equal(skillLevel(book, 'comet'), 8, 'stage 1 holds it at level 8');
	book = addSkillXp({ ...book, stage: { comet: 2 } }, 'comet', SKILL_XP_CAP);
	assert.equal(skillLevel(book, 'comet'), SKILL_MAX_LEVEL);
});

test('the XP curve is geometric: each step is 1.5 times the one before and the thresholds climb', () => {
	const steps = SKILL_LEVEL_XP.slice(1).map((xp, i) => xp - SKILL_LEVEL_XP[i]);
	for (let i = 1; i < steps.length; i++) assert.ok(Math.abs(steps[i] / steps[i - 1] - SKILL_XP.growth) < 0.01, `step ${i}`);
	assert.equal(SKILL_LEVEL_XP[1], SKILL_XP.firstStep);
});
