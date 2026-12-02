import test from 'node:test';
import assert from 'node:assert/strict';
import { freshGame, rawSnapshot } from '../helpers';
import { EMBER_UPGRADES } from '../../src/config/rebirth';
import { miningPower } from '../../src/lib/rocks';
import { sanitizeSave } from '../../src/lib/sanitizeSave';
import { craftLuckBonus, merchantCombat, merchantIncomeMultiplier, merchantLuck, sellMultiplier } from '../../src/utils/game/merchant';
import { emberSpent } from '../../src/utils/game/rebirth';
import type { PrestigeState } from '../../src/types/game';

const IDS = ['treasury', 'warlord', 'goldenage', 'merchantprince', 'grandartisan', 'deepvein', 'cleanforge', 'masterwork'] as const;
const maxed = Object.fromEntries(IDS.map((id) => [id, EMBER_UPGRADES[id].maxLevel]));
const prestige = (upgrades: PrestigeState['upgrades']): PrestigeState => ({ rebirths: 1, legacyPoints: 0, legacyEarned: 0, upgrades });

test('Ascension: each upgrade adds into the bracket of its Ember twin', () => {
	const all = prestige(maxed);
	assert.equal(merchantIncomeMultiplier({}, all).toFixed(2), '1.40');
	assert.equal(merchantIncomeMultiplier({}, prestige({ ...maxed, overseer: 10 })).toFixed(2), '1.70');
	assert.equal(merchantCombat({}, all).physPct, 60);
	assert.equal(merchantCombat({}, all).magicPct, 60);
	assert.equal(merchantLuck({}, all), 60);
	assert.equal(craftLuckBonus(all), 30);
	assert.equal(sellMultiplier({ prestige: all }).toFixed(2), '1.50');
	assert.equal(miningPower(all), 4);
	assert.equal(miningPower(prestige({ ...maxed, miningpower: 1 })), 5);
});

test('Ascension: an end-game goal of about a million Embers in all', () => {
	const total = emberSpent(maxed);
	assert.ok(total > 1_000_000 && total < 1_200_000, `total ${total}`);
	for (const id of IDS) assert.ok(EMBER_UPGRADES[id].baseCost >= 400, `${id} is not an early purchase`);
});

test('a save holding more than a million Embers loads', () => {
	freshGame();
	const raw = rawSnapshot();
	raw.prestige = { rebirths: 400, legacyPoints: 0, legacyEarned: 2_500_000, upgrades: maxed, shopVersion: 2 };
	const out = sanitizeSave(raw);
	assert.equal(out.ok, true, out.ok ? '' : out.reason);
	if (out.ok) assert.equal(out.state.prestige.legacyPoints, 2_500_000 - emberSpent(maxed));
});
