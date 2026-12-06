import test from 'node:test';
import assert from 'node:assert/strict';
import { COMBAT } from '../../src/config/combatConfig';
import { bossIntervalFor, bossIntervalSec } from '../../src/lib/offline/tickets';

test('the boss timer is unchanged up to rebirth 5 (1.5 h, then 1 h from the third rebirth)', () => {
	assert.equal(bossIntervalFor(0), COMBAT.spawn.bossIntervalSec);
	for (let r = 0; r < COMBAT.spawn.bossFastFromRebirths; r++) assert.equal(bossIntervalFor(r), 5400, `rebirth ${r}`);
	for (let r = COMBAT.spawn.bossFastFromRebirths; r <= COMBAT.spawn.bossShrinkFrom; r++) assert.equal(bossIntervalFor(r), 3600, `rebirth ${r}`);
});

test('after rebirth 5 every rebirth brings the boss sooner, never below the floor', () => {
	for (let r = 1; r <= 200; r++) assert.ok(bossIntervalFor(r) <= bossIntervalFor(r - 1), `rebirth ${r}`);
	for (let r = COMBAT.spawn.bossShrinkFrom + 1; r <= 12; r++) assert.ok(bossIntervalFor(r) < bossIntervalFor(r - 1), `strictly sooner at rebirth ${r}`);
	assert.equal(bossIntervalFor(200), COMBAT.spawn.bossMinIntervalSec);
	assert.equal(bossIntervalFor(Number.NaN), bossIntervalFor(0));
	assert.equal(bossIntervalFor(-4), bossIntervalFor(0));
});

test('Luck still shortens the timer on top, to half at most', () => {
	assert.equal(bossIntervalSec(0, 10), bossIntervalFor(10));
	assert.ok(bossIntervalSec(1_000_000, 50) >= COMBAT.spawn.bossMinIntervalSec / 2 - 1e-6);
});
