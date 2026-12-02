import test from 'node:test';
import assert from 'node:assert/strict';
import { ACHIEVEMENTS } from '../../src/catalog/achievements';
import { deedCap, goalOfCondition } from '../../src/catalog/deedCaps';
import { DEED_GOAL_FIXES } from '../../src/catalog/deedGoalFixes';

// IDL-424 follow-up: a tier that asks for more than the game can give (50 animals of a kind when a pen holds 44) can never be earned. Every numeric goal must fit its kind's cap.

test('no deed tier asks for more than the game can give', () => {
	const tooHigh: string[] = [];
	for (const a of ACHIEVEMENTS) {
		const goal = goalOfCondition(a.when);
		if (goal === null) continue;
		const cap = deedCap(a.when);
		if (goal > cap) tooHigh.push(`${a.id}: goal ${goal} > cap ${cap}`);
	}
	assert.deepEqual(tooHigh, []);
});

test('the farm and building tiers match the real pen and biome sizes', () => {
	const goal = (id: string): number | null => goalOfCondition(ACHIEVEMENTS.find((a) => a.id === id)!.when);
	assert.equal(goal('farm_chicken_50'), 44);
	assert.equal(goal('farm_200'), 176);
	assert.equal(goal('build_forest_10'), 9);
});

test('a fixed tier keeps its id and its description carries the new number', () => {
	for (const id of Object.keys(DEED_GOAL_FIXES)) {
		const a = ACHIEVEMENTS.find((x) => x.id === id);
		assert.ok(a, `${id} still exists`);
		const goal = DEED_GOAL_FIXES[id].goal;
		assert.equal(goalOfCondition(a.when), goal, `${id} goal`);
		assert.ok(a.description.includes(goal.toLocaleString('en-US')), `${id} description names ${goal}`);
	}
});
