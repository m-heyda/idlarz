import test from 'node:test';
import assert from 'node:assert/strict';
import { SKILL_LEVEL_XP, SKILL_ROSTER, ROSTER_IDS, skillAtLevel } from '../../src/catalog/skillRoster';
import { skillMaterialName } from '../../src/catalog/skillMaterials';
import type { SkillsReport } from '../../src/lib/offline/skillsTypes';
import { classSkillOf, clearSlot, hotbarOf, placeInSlot, skillCost, skillRows, skillText, slotViews, toggleAuto } from '../../src/lib/skillsView';

// IDL-420: the Skills tab's view logic. The tab shows what the server's report says and asks the server for every change.

const report = (over: Partial<SkillsReport> = {}): SkillsReport => ({
	xp: {},
	stage: {},
	unlocked: [],
	slots: ['heal', 'stun', null],
	auto: [true, true, true],
	cores: {},
	...over,
});
const rowOf = (r: SkillsReport, id: string, level = 50, playerClass: string = 'warrior') => skillRows(r, level, playerClass).find((row) => row.id === id)!;

test('every skill of the roster has a row, the own class skill first and the other classes last', () => {
	const rows = skillRows(report(), 50, 'mage');
	assert.equal(rows.length, ROSTER_IDS.length);
	assert.equal(rows[0].id, 'void_meteor', 'the Mage skill of a Mage');
	assert.deepEqual(
		rows.slice(-3).map((row) => row.status),
		['otherClass', 'otherClass', 'otherClass'],
	);
	assert.deepEqual(
		rows
			.slice(-3)
			.map((row) => row.id)
			.sort(),
		['chain_orbs', 'jade_spire', 'whirlwind'],
	);
});

test('status: ready, waiting for a core, able to unlock, or too low a level', () => {
	assert.equal(rowOf(report(), 'heal').status, 'ready');
	assert.equal(rowOf(report(), 'flame_hand', 50).status, 'needsCore');
	assert.equal(rowOf(report({ cores: { [`ing_${skillMaterialName('fire', 2)}`]: 2 } }), 'flame_hand', 50).status, 'canUnlock');
	assert.equal(
		rowOf(report({ cores: { [`ing_${skillMaterialName('poison', 2)}`]: 2 } }), 'flame_hand', 50).status,
		'needsCore',
		'a core of another school does not open it',
	);
	assert.equal(rowOf(report({ unlocked: ['flame_hand'] }), 'flame_hand', 50).status, 'ready');
	assert.equal(rowOf(report(), 'flame_hand', 10).status, 'lowLevel');
	assert.equal(rowOf(report(), 'whirlwind', 1, 'warrior').status, 'ready', 'a class skill is open from level 1');
	assert.equal(rowOf(report(), 'whirlwind', 50, 'mage').status, 'otherClass');
	assert.equal(rowOf(report(), 'flame_hand', 50).coresHave, 0);
});

test('level and the bar follow the XP; a full bar at a breakthrough level waits, the last level is Max', () => {
	const fresh = rowOf(report(), 'heal');
	assert.deepEqual([fresh.level, fresh.xpInto, fresh.xpStep, fresh.atWall, fresh.maxed], [1, 0, SKILL_LEVEL_XP[1], false, false]);
	const mid = rowOf(report({ xp: { heal: SKILL_LEVEL_XP[1] + 100 } }), 'heal');
	assert.deepEqual([mid.level, mid.xpInto, mid.xpStep], [2, 100, SKILL_LEVEL_XP[2] - SKILL_LEVEL_XP[1]]);
	const wall = rowOf(report({ xp: { heal: SKILL_LEVEL_XP[4] - 1 } }), 'heal');
	assert.equal(wall.level, 4);
	assert.equal(wall.atWall, true, 'stage 0 holds a skill just under level 5');
	const past = rowOf(report({ xp: { heal: SKILL_LEVEL_XP[4] - 1 }, stage: { heal: 1 } }), 'heal');
	assert.equal(past.atWall, false, 'a breakthrough lifts the wall');
	const max = rowOf(report({ xp: { heal: SKILL_LEVEL_XP[9] }, stage: { heal: 2 } }), 'heal');
	assert.deepEqual([max.level, max.maxed, max.xpStep, max.atWall], [10, true, 0, false]);
});

test('the slots: open at the character levels 5, 10 and 30, with the skill and Auto of each', () => {
	assert.deepEqual(
		slotViews(report(), 4).map((slot) => slot.open),
		[false, false, false],
	);
	assert.deepEqual(
		slotViews(report(), 10).map((slot) => [slot.open, slot.opensAt, slot.id]),
		[
			[true, 5, 'heal'],
			[true, 10, 'stun'],
			[false, 30, null],
		],
	);
	assert.deepEqual(
		slotViews(report({ auto: [true, false, true] }), 30).map((slot) => slot.auto),
		[true, false, true],
	);
});

test('placing a skill moves it, a filled target swaps, and emptying and Auto change one slot only', () => {
	assert.deepEqual(placeInSlot(['heal', 'stun', null], 'comet', 2), ['heal', 'stun', 'comet']);
	assert.deepEqual(placeInSlot(['heal', 'stun', null], 'heal', 2), [null, 'stun', 'heal'], 'moved out of its slot');
	assert.deepEqual(placeInSlot(['heal', 'stun', null], 'stun', 0), ['stun', 'heal', null], 'a swap');
	assert.deepEqual(placeInSlot(['heal', 'stun', null], 'heal', 1), ['stun', 'heal', null]);
	assert.deepEqual(placeInSlot(['heal'], 'comet', 1), ['heal', 'comet', null], 'a short list is padded');
	assert.deepEqual(clearSlot(['heal', 'stun', 'comet'], 1), ['heal', null, 'comet']);
	assert.deepEqual(toggleAuto([true, true, true], 2), [true, true, false]);
	assert.deepEqual(toggleAuto([true, false, true], 1), [true, true, true]);
});

test('the texts come from the numbers: no skill is left without one, and a higher level reads stronger', () => {
	for (const id of ROSTER_IDS) {
		assert.ok(skillText(id, 1).length > 10, id);
		assert.match(skillCost(id, 1), /mana, \d+ s cooldown/);
	}
	assert.match(skillText('flame_hand', 1), /7% of your damage every second for 8 s/);
	assert.match(skillText('flame_hand', 10), /13% of your damage/);
	assert.match(skillText('heal', 1), /Restores 25% of your max HP/);
	assert.match(skillText('heal', 10), /Restores 32% of your max HP/, 'Heal grows with its level');
	assert.match(skillText('stun', 1), /for 10 s/);
	assert.match(skillText('stun', 10), /for 11\.[34] s/);
	assert.match(skillCost('heal', 1), /20 mana, 12 s cooldown/);
	assert.match(skillCost('heal', 10), /25 mana, 11 s cooldown/);
	assert.ok(skillAtLevel('flame_hand', 10).power > SKILL_ROSTER.flame_hand.base.power, 'a higher level burns harder');
});

test('the hotbar holds the skill of each open slot with its numbers at its level, and the level a closed slot opens at', () => {
	const bar = hotbarOf(report({ slots: ['heal', 'flame_hand', null], xp: { flame_hand: SKILL_LEVEL_XP[3] }, auto: [true, false, true] }), 12);
	assert.deepEqual(
		bar.map((slot) => [slot.open, slot.id, slot.auto]),
		[
			[true, 'heal', true],
			[true, 'flame_hand', false],
			[false, null, true],
		],
	);
	assert.deepEqual([bar[0].manaCost, bar[0].cooldownSec, bar[0].level], [20, 12, 1], 'Heal keeps its own numbers');
	assert.equal(bar[1].level, 4);
	assert.ok(bar[1].manaCost > 30 && bar[1].cooldownSec < 20, 'a higher level costs more mana and cools down faster');
	assert.equal(bar[2].opensAt, 30);
	assert.equal(
		hotbarOf(report({ slots: ['heal', 'stun', null] }), 4)[0].id,
		null,
		'a slot the level has not opened shows nothing even when the report names a skill',
	);
});

test('each class has one skill for the pickers, with a one-sentence line', () => {
	assert.deepEqual(
		['warrior', 'paladin', 'ranger', 'mage'].map((c) => classSkillOf(c)?.name),
		['Whirlwind', 'Jade Spire', 'Chain Orbs', 'Void Meteor'],
	);
	assert.equal(classSkillOf('nobody'), null);
	assert.equal(classSkillOf(undefined), null);
	for (const c of ['warrior', 'paladin', 'ranger', 'mage']) {
		const line = classSkillOf(c)!.line;
		assert.ok(line.endsWith('.') && !line.includes('. '), line);
	}
});

test('a skill at its wall shows the Break through state: the core it takes, whether one is held, and the two breakthroughs', () => {
	const wall = SKILL_LEVEL_XP[4] - 1;
	const none = rowOf(report({ xp: { heal: wall } }), 'heal');
	assert.deepEqual([none.atWall, none.canBreak, none.breakCoresHave, none.breakCoreLabel], [true, false, 0, 'Greater Body Core']);
	const held = rowOf(report({ xp: { heal: wall }, cores: { ing_skill_body_3: 2 } }), 'heal');
	assert.deepEqual([held.canBreak, held.breakCoresHave], [true, 2]);
	assert.equal(rowOf(report({ xp: { heal: wall }, cores: { ing_skill_body_2: 2, ing_skill_body_4: 2 } }), 'heal').canBreak, false, 'no other tier stands in');
	assert.equal(rowOf(report({ cores: { ing_skill_body_3: 2 } }), 'heal').canBreak, false, 'the bar has to be full');
	const second = rowOf(report({ xp: { heal: SKILL_LEVEL_XP[8] - 1 }, stage: { heal: 1 }, cores: { ing_skill_body_4: 1 } }), 'heal');
	assert.deepEqual(
		[second.canBreak, second.breakCoreLabel, second.breakthroughs.map((b) => [b.level, b.reached])],
		[
			true,
			'Perfect Body Core',
			[
				[4, true],
				[8, false],
			],
		],
	);
	assert.equal(
		rowOf(report({ xp: { heal: SKILL_LEVEL_XP[9] }, stage: { heal: 2 }, cores: { ing_skill_body_4: 1 } }), 'heal').canBreak,
		false,
		'nothing left to break through',
	);
});
