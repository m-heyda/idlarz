import test from 'node:test';
import assert from 'node:assert/strict';
import { api, freshGame, rawSnapshot, store } from '../helpers';
import { sanitizeSave } from '../../src/lib/sanitizeSave';
import { settleEmbers, titheLevelBound } from '../../src/lib/cloudSave/emberModel';
import { DEFAULT_DERIVED, type SaveSummary } from '../../src/lib/cloudSave/summary';
import { EMBER_UPGRADES, type EmberUpgradeId } from '../../src/config/rebirth';
import { HARD_LIMITS } from '../../src/config/limits';
import { emberEffect, emberEffectAt, emberTailLevels } from '../../src/utils/game/emberEffects';
import { emberGain, emberSpent, emberUpgradeCost } from '../../src/utils/game/rebirth';
import { buildTimeReduction } from '../../src/lib/buildings';
import { refundOldShop } from '../../src/lib/emberShopMigration';
import { SHOP_VERSION } from '../../src/config/rebirth';
import type { PrestigeState } from '../../src/types/game';
const REBIRTH_PRESTIGE: PrestigeState = { rebirths: 0, legacyPoints: 0, legacyEarned: 0, upgrades: {} };
const TAILED: EmberUpgradeId[] = ['tithe', 'overseer'];
const at = (id: EmberUpgradeId, level: number): PrestigeState => ({ rebirths: 1, legacyPoints: 0, legacyEarned: 1, upgrades: { [id]: level } });

test('Eternal Tithe and Overseer have a tail up to the 1,000-level ceiling; nothing else does', () => {
	for (const id of Object.keys(EMBER_UPGRADES) as EmberUpgradeId[]) {
		const tail = emberTailLevels(id);
		if (TAILED.includes(id)) {
			assert.ok(tail > 0, id);
			assert.equal(EMBER_UPGRADES[id].maxLevel + tail, HARD_LIMITS.emberUpgradeLevel, id);
		} else assert.equal(tail, 0, id);
	}
});

test('the tail prices: the last finite price times 2.2 per tail level, strictly rising across the boundary', () => {
	// Eternal Tithe: 5 / 10 / 20 / 40 / 80, then 80 x 2.2 = 176, 80 x 2.2^2 = 387.2 -> 388
	assert.equal(emberUpgradeCost('tithe', 4), 80);
	assert.equal(emberUpgradeCost('tithe', 5), 176);
	assert.equal(emberUpgradeCost('tithe', 6), 388);
	// Overseer: ceil(4 x 1.4^9) = 83 for level 10, then ceil(4 x 1.4^9 x 2.2) = 182
	assert.equal(emberUpgradeCost('overseer', 9), 83);
	assert.equal(emberUpgradeCost('overseer', 10), 182);
	for (const id of TAILED) {
		const top = EMBER_UPGRADES[id].maxLevel + emberTailLevels(id);
		for (let level = 1; level < 60; level++) assert.ok(emberUpgradeCost(id, level) > emberUpgradeCost(id, level - 1), `${id} ${level}`);
		assert.ok(emberUpgradeCost(id, top - 1) > 0, 'never NaN');
	}
});

test('a tail level adds a quarter of a finite step, and the top is finite', () => {
	for (const id of TAILED) {
		const { maxLevel, effectPerLevel } = EMBER_UPGRADES[id];
		const step = emberEffectAt(id, maxLevel + 1) - emberEffectAt(id, maxLevel);
		assert.ok(Math.abs(step - effectPerLevel * 0.25) < 1e-12, id);
		assert.equal(emberEffect(at(id, maxLevel + 1), id), emberEffectAt(id, maxLevel + 1));
		assert.ok(Number.isFinite(emberEffectAt(id, maxLevel + emberTailLevels(id))), id);
		// never past the ceiling, whatever a save says
		assert.equal(emberEffectAt(id, 1e9), emberEffectAt(id, maxLevel + emberTailLevels(id)));
	}
	// an upgrade with no tail stops at its maximum, as before
	assert.equal(emberEffect(at('thrift', 50), 'thrift'), EMBER_UPGRADES.thrift.maxLevel * EMBER_UPGRADES.thrift.effectPerLevel);
});

test('buyEmberUpgrade goes past the maximum into the tail only where there is one', () => {
	freshGame();
	const max = EMBER_UPGRADES.tithe.maxLevel;
	store.setState({
		prestige: {
			rebirths: 3,
			legacyPoints: 1000,
			legacyEarned: 1000 + emberSpent({ tithe: max, thrift: 10 }),
			upgrades: { tithe: max, thrift: 10 },
			shopVersion: SHOP_VERSION,
		},
	});
	assert.equal(api().buyEmberUpgrade('tithe'), true);
	assert.equal(api().prestige.upgrades.tithe, max + 1);
	assert.equal(api().prestige.legacyPoints, 1000 - 176);
	assert.equal(api().buyEmberUpgrade('thrift'), false, 'no tail: refused at the maximum');

	const ceiling = HARD_LIMITS.emberUpgradeLevel;
	store.setState({ prestige: { ...api().prestige, legacyPoints: 1e9, upgrades: { tithe: ceiling } } });
	assert.equal(api().buyEmberUpgrade('tithe'), false, 'refused at the ceiling');
});

test('the old-shop refund leaves tail levels of a current shop alone', () => {
	const p: PrestigeState = { rebirths: 9, legacyPoints: 0, legacyEarned: 5000, upgrades: { tithe: 8, overseer: 12 }, shopVersion: SHOP_VERSION };
	assert.deepEqual(refundOldShop(p).upgrades, { tithe: 8, overseer: 12 });
});

test('the three build-time upgrades and Master Builders reach 50 % and never pass the 60 % cap', () => {
	const prestige: PrestigeState = { rebirths: 5, legacyPoints: 0, legacyEarned: 1, upgrades: { builders: 10, buildtime: 10, idoltime: 10 } };
	for (const kind of ['castle', 'building', 'idol'] as const) {
		const cut = buildTimeReduction(prestige, 0, kind);
		assert.ok(cut >= 0.5 && cut <= 0.6, `${kind}: ${cut}`);
		assert.ok(buildTimeReduction(prestige, 100, kind) <= 0.6, `${kind} with a big Idol bonus`);
	}
});

test('a save keeps tail levels it paid for and is clamped to the ceiling', () => {
	freshGame();
	const raw = JSON.parse(JSON.stringify(rawSnapshot()));
	raw.prestige = { rebirths: 9, legacyPoints: 0, legacyEarned: 100_000, upgrades: { tithe: 8, thrift: 50 }, shopVersion: SHOP_VERSION };
	const kept = sanitizeSave(raw);
	assert.equal(kept.ok, true);
	if (kept.ok) {
		assert.equal(kept.state.prestige.upgrades.tithe, 8, 'tail levels survive a reload');
		assert.equal(kept.state.prestige.upgrades.thrift, EMBER_UPGRADES.thrift.maxLevel, 'no tail: clamped to the maximum');
	}
	raw.prestige.upgrades = { overseer: 5000 };
	raw.prestige.legacyEarned = 1_000_000_000;
	const forged = sanitizeSave(raw);
	// level 1,000 costs far more than a billion Embers: the shop is dearer than everything earned and the save is refused
	assert.equal(forged.ok, false);
	assert.ok(emberSpent({ overseer: HARD_LIMITS.emberUpgradeLevel }) > 1e9);
});

test("the server's Ember bound counts the Eternal Tithe tail the account's Embers could pay for", () => {
	const max = EMBER_UPGRADES.tithe.maxLevel;
	assert.equal(titheLevelBound(0), max, 'never below the old bound');
	assert.equal(titheLevelBound(155), max); // 5+10+20+40+80
	assert.equal(titheLevelBound(155 + 176), max + 1);
	assert.equal(titheLevelBound(155 + 176 + 387), max + 1);
	assert.equal(titheLevelBound(155 + 176 + 388), max + 2);
	assert.ok(titheLevelBound(1e9) < max + 25, 'a billion Embers buys only a short tail');
	// a rebirth from a save with a deep enough account may claim the tail's extra Embers, one with too few Embers may not (the loose bound: `requireServerRebirth` off, its rollback path)
	const prev = (legacyEarned: number) => ({
		summary: {
			rebirths: 9,
			legacyEarned,
			castleLevel: 6,
			derived: { ...DEFAULT_DERIVED, purchased: 1000, castleUpgrade: null },
		} as unknown as SaveSummary,
		serverSavedAt: 0,
	});
	const tail = { ...REBIRTH_PRESTIGE, upgrades: { tithe: max + 1 } };
	const gain = emberGain(6, 1100, { tithe: 10 }, 9, tail);
	const rich = settleEmbers(prev(10_000), { rebirths: 10, legacyEarned: 10_000 + gain, playSeconds: 1e7 }, null, false);
	assert.equal(rich.clamped, false);
	const poor = settleEmbers(prev(200), { rebirths: 10, legacyEarned: 200 + gain, playSeconds: 1e7 }, null, false);
	assert.equal(poor.clamped, true);
});
