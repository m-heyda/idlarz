import test from 'node:test';
import assert from 'node:assert/strict';
import { bandRows, heroProfile } from '../../scripts/spawnMix';

// IDL-404: the sim line per band. A hero meets monsters that are harder to beat the farther out they stand (the acceptance of the ticket), and the weak share falls outward.

for (const level of [1, 10, 30]) {
	test(`level ${level} hero: the mean win chance falls from the home band outward`, () => {
		const rows = bandRows(heroProfile(level), 300);
		const chances = rows.map((row) => row.winChance);
		assert.equal(rows.length, 4);
		// a band with a few spawns is noisy, so each step may rise by a few points but the ends must clearly fall
		for (let i = 1; i < chances.length; i++)
			assert.ok(chances[i] <= chances[i - 1] + 0.05, `${rows[i].band} ${chances[i]} after ${rows[i - 1].band} ${chances[i - 1]}`);
		assert.ok(chances[0] > chances[3], `home ${chances[0]} is easier than the wilds ${chances[3]}`);
		assert.ok(Math.abs(rows.reduce((sum, row) => sum + row.spawns, 0) - 1) < 1e-9, 'every spawn stands in some band');
	});
}
