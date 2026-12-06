import test from 'node:test';
import assert from 'node:assert/strict';
import { api, freshGame, store, tileAt } from '../helpers';
import { CASTLE_UPGRADE, CASTLE_X, CASTLE_Y } from '../../src/config/castle';
import { patchTile } from '../../src/utils/world';
import { PRICE_CURVE } from '../../src/config/rebirth';
import { calculateTileCost, castleUpgradeCost, rebirthPriceMultiplier } from '../../src/utils/game/costs';

test('the price multiplier is 1 up to the end of the content (rebirth 5)', () => {
	for (let r = 0; r <= PRICE_CURVE.from; r++) assert.equal(rebirthPriceMultiplier(r), 1, `rebirth ${r}`);
	assert.equal(rebirthPriceMultiplier(-3), 1);
	assert.equal(rebirthPriceMultiplier(Number.NaN), 1);
});

test('the price multiplier grows with every rebirth after that and stays finite', () => {
	for (let r = PRICE_CURVE.from + 1; r <= 200; r++) assert.ok(rebirthPriceMultiplier(r) > rebirthPriceMultiplier(r - 1), `rebirth ${r}`);
	const top = rebirthPriceMultiplier(200);
	assert.ok(Number.isFinite(top) && top < 1e200, `rebirth 200: ${top}`);
});

test('rebirths 0 to 5 price tiles exactly as before', () => {
	for (const n of [0, 1, 15, 100, 400, 1000]) {
		for (let r = 0; r <= PRICE_CURVE.from; r++) assert.deepEqual(calculateTileCost(n, 0, r), calculateTileCost(n), `${n} tiles, rebirth ${r}`);
		assert.deepEqual(calculateTileCost(n, 12, 3), calculateTileCost(n, 12));
	}
});

test('a later rebirth multiplies the tile price (gold and every extra part)', () => {
	for (const n of [100, 400, 1000]) {
		const m = rebirthPriceMultiplier(10);
		const base = calculateTileCost(n, 0, 0);
		const late = calculateTileCost(n, 0, 10);
		assert.equal(late.gold, Math.floor(base.gold * m));
		for (const [key, amount] of Object.entries(base.resources))
			assert.ok((late.resources[key as keyof typeof late.resources] ?? 0) >= Math.floor((amount ?? 0) * m) - 1, key);
	}
});

test('the castle costs to level 10 never move; levels 11 to 15 follow the multiplier', () => {
	for (let from = 1; from < 10; from++) assert.deepEqual(castleUpgradeCost(from, 20), CASTLE_UPGRADE.upgradeCosts[from - 1], `level ${from}`);
	const m = rebirthPriceMultiplier(12);
	for (let from = 10; from < 15; from++) {
		const base = CASTLE_UPGRADE.upgradeCosts[from - 1] as Record<string, number>;
		const late = castleUpgradeCost(from, 12) as Record<string, number>;
		for (const key of Object.keys(base)) assert.equal(late[key], Math.floor(base[key] * m), `level ${from} ${key}`);
		assert.deepEqual(castleUpgradeCost(from, PRICE_CURVE.from), base);
	}
	assert.equal(castleUpgradeCost(15, 12), undefined, 'no step above the top level');
});

test('a castle that reaches level 10 after rebirth 5 asks the curve price for the Castle Expansion step', () => {
	freshGame();
	store.setState((s) => ({
		prestige: { ...s.prestige, rebirths: 12 },
		tiles: patchTile(s.tiles, CASTLE_X, CASTLE_Y, { level: 9 }),
		castleUpgrade: { toLevel: 10, remainingSec: 1 },
	}));
	api().tick(10_000);
	const castle = tileAt(api().tiles, CASTLE_X, CASTLE_Y);
	assert.equal(castle.level, 10);
	assert.deepEqual(castle.upgradeCost, castleUpgradeCost(10, 12));
	assert.ok((castle.upgradeCost?.gold ?? 0) > (CASTLE_UPGRADE.upgradeCosts[9].gold ?? 0));
});
