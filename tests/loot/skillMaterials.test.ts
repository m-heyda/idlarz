import assert from 'node:assert/strict';
import { test } from 'node:test';
import { INGREDIENT_BY_ID } from '@/catalog/ingredients';
import { RECIPE_BY_ID } from '@/catalog/recipes';
import { BOSS_KILLS_PER_FRAGMENT, SKILL_CRAFT_RATIO, SKILL_FRAGMENT, SKILL_MATERIALS, SKILL_SCHOOLS, skillMaterialName } from '@/catalog/skillMaterials';
import { MONSTERS } from '@/config/combatConfig';
import { rollKillLoot } from '@/lib/loot/kill';
import { rollSkillFragment } from '@/lib/loot/skillFragments';
import { mulberry32 } from '@/lib/rng';
import { rawNeeds } from '@/lib/craftReach';

// IDL-359: the skill materials. Boss fragments of a random school, pity after ten boss kills, and cores crafted three to one.

const KEY = /^ing_skill_(fire|poison|arcane|body)_[1-4]$/;
const ctx = { goldPerSec: 100, xpPerSec: 10, luck: 0 };
const boss = Object.entries(MONSTERS).find(([, def]) => def.grade === 'boss' && def.spawn.biomes[0] === 'plains')![0];
const normal = Object.entries(MONSTERS).find(([, def]) => def.grade !== 'boss')![0];

test('sixteen pieces: four schools times four tiers, each an ingredient of the crafting bag', () => {
	assert.equal(SKILL_MATERIALS.length, 16);
	for (const m of SKILL_MATERIALS) {
		const ingredient = INGREDIENT_BY_ID.get(`ing_${m.name}`);
		assert.ok(ingredient, m.name);
		assert.equal(ingredient.tier, m.tier);
	}
});

test('two pieces of a tier craft one of the next, so a tier 4 core is 8 fragments', () => {
	for (const school of SKILL_SCHOOLS) {
		for (const tier of [2, 3, 4] as const) {
			const recipe = RECIPE_BY_ID[skillMaterialName(school, tier)];
			assert.ok(recipe, `${school} ${tier}`);
			assert.deepEqual(recipe.inputs, [{ component: `ing_${skillMaterialName(school, (tier - 1) as 1 | 2 | 3)}`, qty: SKILL_CRAFT_RATIO }]);
		}
		const top = rawNeeds(RECIPE_BY_ID[skillMaterialName(school, 4)]).ingredients;
		assert.deepEqual([...top], [[`ing_${skillMaterialName(school, 1)}`, SKILL_CRAFT_RATIO ** 3]]);
	}
});

test('a boss gives a fragment with the chance, the pity makes the tenth miss certain, and a normal monster gives nothing', () => {
	let hits = 0;
	const schools = new Set<string>();
	for (let seed = 1; seed <= 2000; seed++) {
		const r = rollSkillFragment(true, 'plains', 0, mulberry32(seed));
		const keys = Object.keys(r.stash);
		if (keys.length) {
			hits++;
			assert.match(keys[0], KEY);
			assert.ok(keys[0].endsWith('_1'), 'a plains boss gives tier 1');
			schools.add(keys[0].split('_')[2]);
			assert.equal(r.misses, 0);
		} else assert.equal(r.misses, 1);
	}
	assert.ok(Math.abs(hits / 2000 - SKILL_FRAGMENT.chance) < 0.05, `${hits} of 2000`);
	assert.equal(schools.size, 4, 'every school comes up');
	for (let seed = 1; seed <= 100; seed++) {
		const forced = rollSkillFragment(true, 'plains', SKILL_FRAGMENT.pityAfter - 1, () => 0.99);
		assert.equal(Object.keys(forced.stash).length, 1, 'the tenth kill without one always gives it');
		assert.equal(forced.misses, 0);
	}
	const none = rollSkillFragment(false, 'plains', 5, mulberry32(1));
	assert.deepEqual(none, { stash: {}, misses: null });
	assert.ok(BOSS_KILLS_PER_FRAGMENT > 2 && BOSS_KILLS_PER_FRAGMENT < 3);
});

test('the tier follows the boss biome and a tier 4 piece never drops', () => {
	const tiers = new Set<number>();
	for (const [biome, tier] of Object.entries(SKILL_FRAGMENT.tierOfBiome)) {
		const r = rollSkillFragment(true, biome, 99, () => 0);
		assert.ok(Object.keys(r.stash)[0].endsWith(`_${tier}`), biome);
		tiers.add(tier);
	}
	assert.deepEqual([...tiers].sort(), [1, 2, 3]);
});

test('a boss kill stashes the fragment and carries the pity counter; a normal kill leaves the counter alone (the loot is rolled from a sealed rng)', () => {
	let gave = 0;
	for (let seed = 1; seed <= 300; seed++) {
		const kill = rollKillLoot({ type: boss as never, level: 20 }, { ...ctx, pity: { [SKILL_FRAGMENT.pityKey]: 9 } }, mulberry32(seed));
		assert.equal(kill.pity[SKILL_FRAGMENT.pityKey], 0, 'the pity forced a fragment');
		if (Object.keys(kill.stash).some((k) => KEY.test(k))) gave++;
	}
	assert.equal(gave, 300);
	const plain = rollKillLoot({ type: normal as never, level: 5 }, { ...ctx, pity: { [SKILL_FRAGMENT.pityKey]: 4 } }, mulberry32(3));
	assert.equal(plain.pity[SKILL_FRAGMENT.pityKey], 4);
	assert.ok(!Object.keys(plain.stash).some((k) => KEY.test(k)));
});
