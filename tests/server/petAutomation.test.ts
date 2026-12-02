import test from 'node:test';
import assert from 'node:assert/strict';
import { PETS } from '../../src/catalog/pets';
import { ROCK } from '../../src/config/rocks';
import {
	PET_CHEST_MS,
	PET_CLAIM_MS,
	PET_HIT_MS,
	PET_REACH,
	PET_SELL_MS,
	WORK_SPEECH,
	dueCount,
	isRoaming,
	nearestSpot,
	shouldWork,
	stepToward,
} from '../../src/lib/petAutomation';

// The helper pets' chores as pure rules: which target, how fast, how often, and when a pet may work at all.

test('the Dachshund hits 5 times a second, well inside what the server allows a rock', () => {
	assert.equal(1000 / PET_HIT_MS, 5);
	assert.ok(1000 / PET_HIT_MS < ROCK.maxCps, 'under the server token bucket rate');
});

test('every deed pet has a chore with speech lines, the intervals are the documented ones, Yuki has none', () => {
	for (const pet of PETS.filter((p) => 'deed' in p.unlock)) {
		assert.ok(pet.automation && WORK_SPEECH[pet.automation].length >= 3, pet.id);
	}
	assert.equal(PETS.find((p) => p.id === 'yuki')?.automation, undefined);
	assert.equal(PET_CHEST_MS, 1500);
	assert.equal(PET_SELL_MS, 300_000);
	assert.equal(PET_CLAIM_MS, 60_000);
	assert.deepEqual(
		PETS.filter((p) => p.automation).map((p) => [p.id, p.automation]),
		[
			['dachshund', 'mineRocks'],
			['cat', 'openChests'],
			['hamster', 'sellJunk'],
			['rabbit', 'claimDeeds'],
		],
	);
});

test('nearestSpot picks the closest target, or null', () => {
	assert.equal(nearestSpot({ x: 0, y: 0 }, []), null);
	assert.deepEqual(
		nearestSpot({ x: 0, y: 0 }, [
			{ x: 5, y: 5 },
			{ x: 2, y: 1 },
			{ x: -3, y: 0 },
		]),
		{ x: 2, y: 1 },
	);
});

test('stepToward runs at 3 tiles a second, stops beside the target and faces the way it runs', () => {
	const first = stepToward({ x: 0, y: 0 }, { x: 10, y: 0 }, 1000);
	assert.equal(first.pos.x, 3);
	assert.equal(first.arrived, false);
	assert.equal(first.facing, 'right');
	assert.equal(stepToward({ x: 10, y: 0 }, { x: 0, y: 0 }, 100).facing, 'left');
	// a long step never overshoots: it stops PET_REACH from the target
	const near = stepToward({ x: 0, y: 0 }, { x: 2, y: 0 }, 10_000);
	assert.ok(Math.abs(near.pos.x - (2 - PET_REACH)) < 1e-9);
	assert.equal(near.arrived, true);
	// already there: no move
	const there = stepToward({ x: 1, y: 1 }, { x: 1.2, y: 1 }, 100);
	assert.deepEqual(there.pos, { x: 1, y: 1 });
	assert.equal(there.arrived, true);
	// it gets there in a finite number of steps
	let pos = { x: 0, y: 0 };
	for (let i = 0; i < 200 && !stepToward(pos, { x: 12, y: -7 }, 100).arrived; i++) pos = stepToward(pos, { x: 12, y: -7 }, 100).pos;
	assert.ok(stepToward(pos, { x: 12, y: -7 }, 100).arrived);
});

test('dueCount: one at a time by default, never a burst after a hidden tab', () => {
	assert.equal(dueCount(0, 199, PET_HIT_MS), 0);
	assert.equal(dueCount(0, 200, PET_HIT_MS), 1);
	assert.equal(dueCount(0, 60_000, PET_HIT_MS), 1);
	assert.equal(dueCount(0, 60_000, PET_HIT_MS, 3), 3);
});

test('a pet works only with a chore, the switch on, the game running and the tab in front', () => {
	const ok = { automation: 'mineRocks' as const, helps: true, gameRunning: true, visible: true };
	assert.equal(shouldWork(ok), true);
	assert.equal(shouldWork({ ...ok, automation: undefined }), false);
	assert.equal(shouldWork({ ...ok, helps: false }), false);
	assert.equal(shouldWork({ ...ok, gameRunning: false }), false);
	assert.equal(shouldWork({ ...ok, visible: false }), false);
});

test('only the Dachshund and the Cat roam the map', () => {
	assert.equal(isRoaming('mineRocks'), true);
	assert.equal(isRoaming('openChests'), true);
	assert.equal(isRoaming('sellJunk'), false);
	assert.equal(isRoaming('claimDeeds'), false);
});
