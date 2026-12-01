import test from 'node:test';
import assert from 'node:assert/strict';
import { INGREDIENTS } from '../../src/catalog/ingredients';
import { BOSS_DROPS, FAMILY_DROPS, MONSTER_DROPS } from '../../src/catalog/monsterDrops';
import { RECIPES } from '../../src/catalog/recipes';
import { JUNK_ROLL_IDS } from '../../src/lib/loot/junkDrops';
import { ROCK_DROPS, ROCK_TIERS, ROCK_TIER_ORDER } from '../../src/config/rocks';
import { hasSource, hoursByRocks, rawNeeds, reachRows, rockYield, ROCKS_PER_HOUR } from '../../src/lib/craftReach';

// IDL-381: a recipe is only worth shipping if every input can be obtained. A component input must be made by another recipe or be an ingredient something drops.

const anyDrop = (junkId: string, ingredientId: string): boolean =>
	Object.values(FAMILY_DROPS).some((rows) => rows.some((d) => d.id === junkId)) ||
	Object.values(MONSTER_DROPS).some((rows) => rows.some((d) => d.id === junkId)) ||
	Object.values(BOSS_DROPS).some((rows) => rows.some((d) => d.id === junkId)) ||
	Object.values(ROCK_DROPS).some((table) => table.some((drop) => drop.kind === 'ingredient' && drop.id === ingredientId)) ||
	JUNK_ROLL_IDS.has(junkId);

test('every ingredient a recipe takes is made by another recipe or dropped by a monster, boss, rock or chest', () => {
	const made = new Set(RECIPES.flatMap((r) => ('component' in r.output ? [r.output.component] : [])));
	const byId = new Map(INGREDIENTS.map((i) => [i.id, i]));
	const problems: string[] = [];
	for (const recipe of RECIPES)
		for (const input of recipe.inputs) {
			if (!('component' in input) || made.has(input.component)) continue;
			const ing = byId.get(input.component);
			if (!ing) problems.push(`${recipe.id}: ${input.component} is neither crafted nor an ingredient`);
			else if (!anyDrop(ing.junkId, ing.id)) problems.push(`${recipe.id}: ${input.component} has no source`);
		}
	assert.deepEqual(problems, []);
});

// IDL-410: the same proof for the whole chain. Every crafted component is traced back to what it is made of, and each ingredient at the end of it must have a source (the reach table of docs/generated/craft-sim.md).

test('every recipe traces back to ingredients that exist, and every one of them has a source', () => {
	const ids = new Set(INGREDIENTS.map((i) => i.id));
	const problems: string[] = [];
	for (const recipe of RECIPES) {
		if (recipe.legacy) continue;
		for (const id of rawNeeds(recipe).ingredients.keys()) if (!ids.has(id)) problems.push(`${recipe.id}: ${id} is neither crafted nor an ingredient`);
	}
	for (const row of reachRows()) if (!hasSource(row.sources)) problems.push(`${row.ingredient.id} (needed by ${row.heaviest.recipe.id}) has no source`);
	assert.deepEqual(problems, []);
});

test('rawNeeds replaces a component by what makes it, per piece made', () => {
	const nails = RECIPES.find((r) => r.id === 'copper_nails')!;
	const needs = rawNeeds(nails);
	assert.equal(needs.ingredients.get('ing_copper_ore'), 2, 'one Copper Ingot is two Copper Ore');
	assert.equal(needs.resources.get('coal'), 30, '20 Coal for the ingot and 10 for the nails');
	assert.equal(rawNeeds(nails, 3).ingredients.get('ing_copper_ore'), 6);
});

test('a rock yields each tier chance times its average amount, weighted by how often the tier rolls', () => {
	const total = ROCK_TIER_ORDER.reduce((sum, tier) => sum + ROCK_TIERS[tier].weight, 0);
	let expected = 0;
	for (const tier of ROCK_TIER_ORDER)
		for (const drop of ROCK_DROPS[tier])
			if (drop.kind === 'ingredient' && drop.id === 'ing_flint')
				expected += (ROCK_TIERS[tier].weight / total) * drop.chance * ((drop.qty[0] + drop.qty[1]) / 2);
	assert.ok(expected > 0);
	assert.ok(Math.abs(rockYield('ing_flint') - expected) < 1e-12);
	assert.equal(rockYield('ing_blood'), 0, 'no rock gives it');
	assert.equal(hoursByRocks('ing_blood', 1), Infinity);
	assert.ok(Math.abs(hoursByRocks('ing_flint', 10) - 10 / (expected * ROCKS_PER_HOUR)) < 1e-9);
});

test('no ingredient is slow: the heaviest craft that needs it can be collected from rocks, monsters or bosses in reasonable time (IDL-410)', () => {
	// the skill materials (IDL-359) are the boss-kill pace, tuned in the boss-kill sim (IDL-421): a tier 4 core is 27 fragments at about 2.5 boss kills each (spread over four schools), slow on purpose
	const slow = reachRows()
		.filter((row) => row.slow && !row.ingredient.id.startsWith('ing_skill_'))
		.map(
			(row) =>
				`${row.ingredient.id} for ${row.heaviest.recipe.name}: ${Math.ceil(row.heaviest.qty)} units, rocks ${Math.round(row.rockHours)} h, monsters ${row.kills === null ? 'none' : Math.round(row.kills)} kills, bosses ${row.bossKills === null ? 'none' : Math.round(row.bossKills)} kills`,
		);
	assert.deepEqual(slow, []);
});

test('Gold Ore for the legendary weapons comes from the bosses, not only from rocks', () => {
	const row = reachRows().find((r) => r.ingredient.id === 'ing_gold_ore')!;
	assert.ok(row.sources.boss, 'a boss leaves Gold Ore');
	assert.ok((row.bossKills ?? Infinity) <= 40, `${row.bossKills} boss kills for ${row.heaviest.qty} units`);
});
