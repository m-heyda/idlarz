import test from 'node:test';
import assert from 'node:assert/strict';
import { api, freshGame, store } from '../helpers';
import { GEAR_RECIPES, type GearTarget } from '../../src/catalog/recipes';
import { CRAFT_DISCOUNT_MAX } from '../../src/config/crafting';
import { gearOdds, rollGear, type CraftForge } from '../../src/lib/craftGear';
import { recipeCostGold } from '../../src/lib/crafting';
import { instanceProblem, sellValueOf } from '../../src/lib/itemInstance';
import { sealedRng } from '../../src/lib/offline/seal';
import { craftForge } from '../../src/utils/game/merchant';

const rng = (seed: string, n: number) => sealedRng('forge-test-secret', 'u', 0, seed, n);
const env = (forge?: CraftForge) => ({ craftLevel: 30, luck: 0, intelligence: 5, ...(forge ? { forge } : {}) });
const chances = (grade: string, forge?: CraftForge): Record<string, number> =>
	Object.fromEntries(gearOdds({ grade, slot: 'head' } as GearTarget, env(forge)).rarities.map((r) => [r.id, r.chance]));
const FULL: CraftForge = { common: 1, uncommon: 1 };

test('Clean Forge takes common out of Hide crafts, level by level', () => {
	const none = chances('G2');
	const half = chances('G2', { common: 0.6, uncommon: 0 });
	const full = chances('G2', { common: 1, uncommon: 0 });
	assert.ok(half.common < none.common && half.common > 0);
	assert.deepEqual(full, { uncommon: 1 });
});

test('Masterwork then takes uncommon out: Hide, Iron and Steel craft rare (blue) only', () => {
	for (const grade of ['G2', 'G3', 'G4']) {
		assert.deepEqual(chances(grade, FULL), { rare: 1 }, grade);
		const item = rollGear({ grade, slot: 'head' } as GearTarget, env(FULL), rng(grade, 1))!.item;
		assert.equal(item.rarity, 'rare');
		assert.equal(instanceProblem(item), null, `a rare ${grade} piece is valid in a save`);
	}
	const partly = chances('G3', { common: 1, uncommon: 0.4 });
	assert.ok(partly.rare > 0 && partly.uncommon > 0, 'Iron starts to roll rare with the first level');
});

test('Starter gear stays common and the grades without common or uncommon do not change', () => {
	assert.deepEqual(chances('G1', FULL), { common: 1 });
	for (const grade of ['G5', 'G6', 'G7', 'G8']) assert.deepEqual(chances(grade, FULL), chances(grade), grade);
});

test('no gold printer: also with common and uncommon removed a craft costs more than its piece sells for', () => {
	for (const recipe of GEAR_RECIPES) {
		const target = (recipe.output as { gear: GearTarget }).gear;
		for (const luck of [0, 250]) {
			let sum = 0;
			for (let i = 0; i < 80; i++) sum += sellValueOf(rollGear(target, { craftLevel: 80, luck, intelligence: 105, forge: FULL }, rng(`v${luck}`, i))!.item);
			const mean = sum / 80;
			const cost = recipeCostGold(recipe) * (1 - CRAFT_DISCOUNT_MAX);
			assert.ok(cost > mean * 1.05, `${recipe.id}: costs ${Math.round(cost)} vs mean sell ${Math.round(mean)}`);
		}
	}
});

test('Masterwork can only be bought once Clean Forge is full, and the levels give the shares', () => {
	freshGame();
	store.setState({ prestige: { rebirths: 1, legacyPoints: 500_000, legacyEarned: 500_000, upgrades: {}, shopVersion: 2 } });
	assert.equal(api().buyEmberUpgrade('masterwork'), false, 'locked');
	for (let level = 0; level < 5; level++) assert.equal(api().buyEmberUpgrade('cleanforge'), true);
	assert.equal(api().buyEmberUpgrade('masterwork'), true);
	assert.deepEqual(craftForge(api().prestige), { common: 1, uncommon: 0.2 });
});
