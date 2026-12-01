import { INGREDIENTS, type IngredientDef } from '@/catalog/ingredients';
import { BOSS_KILLS_PER_FRAGMENT, SKILL_SCHOOLS } from '@/catalog/skillMaterials';
import { BOSS_DROPS, FAMILY_DROPS, MONSTER_DROPS, type IngredientDrop } from '@/catalog/monsterDrops';
import { RECIPES, type Recipe } from '@/catalog/recipes';
import { ROCK, ROCK_DROPS, ROCK_TIER_ORDER, ROCK_TIERS } from '@/config/rocks';
import { JUNK_ROLL_IDS } from '@/lib/loot/junkDrops';

// How reachable a crafting ingredient is: where it comes from and how long that takes at the base rates (no Luck). Pure; read by `npm run craft-sim` (the reachability tables of docs/generated/craft-sim.md) and by
// tests/crafting/sources.test.ts. It measures, it does not decide: whether a need is too heavy is a balance call (IDL-410).

/** Rocks that appear per hour of play: one new rock every `ROCK.intervalSec` (the timer runs apart from everything else; Luck can shorten it, never under half). */
export const ROCKS_PER_HOUR = 3600 / ROCK.intervalSec;

const average = (range: readonly [number, number]): number => (range[0] + range[1]) / 2;

/**
 * The ingredients a rock gives, in units per rock: every tier's chance times its average amount, weighted by how often the tier is rolled (`ROCK_TIERS` weights, no Luck).
 * One rock is about a quarter of an hour of play (`ROCKS_PER_HOUR`), so `1 / (rockYield x ROCKS_PER_HOUR)` is the hours one unit takes from rocks alone.
 *
 * @category Economy/Crafting
 * @order 20
 * @formula
 * rock yield = sum over tiers of (tier weight / total weight) x chance x average amount
 */
export const rockYield = (ingredientId: string): number => {
	const total = ROCK_TIER_ORDER.reduce((sum, tier) => sum + ROCK_TIERS[tier].weight, 0);
	let units = 0;
	for (const tier of ROCK_TIER_ORDER)
		for (const drop of ROCK_DROPS[tier])
			if (drop.kind === 'ingredient' && drop.id === ingredientId) units += (ROCK_TIERS[tier].weight / total) * drop.chance * average(drop.qty);
	return units;
};

/** One monster table that leaves an ingredient: who, and units per kill at the monster level the drop starts (the amount per level is left out). */
export interface KillSource {
	from: string;
	perKill: number;
}

const rowsOf = (tables: Readonly<Record<string, readonly IngredientDrop[]>>, junkId: string): KillSource[] =>
	Object.entries(tables).flatMap(([from, rows]) => rows.filter((row) => row.id === junkId).map((row) => ({ from, perKill: row.chance * average(row.qty) })));

const best = (sources: KillSource[]): KillSource | null => sources.reduce<KillSource | null>((a, b) => (a && a.perKill >= b.perKill ? a : b), null);

/** Everything that leaves this ingredient besides rocks: the best family or monster table (units per kill), the best boss table, and whether a chest or the junk roll can give it. */
export interface Sources {
	rock: number;
	monster: KillSource | null;
	boss: KillSource | null;
	chest: boolean;
}

/** A tier 1 skill fragment comes from any boss (IDL-359): one fragment per `BOSS_KILLS_PER_FRAGMENT` kills, spread over the four schools. Higher tiers are crafted. */
const skillFragmentSource = (ingredientId: string): KillSource | null =>
	/^ing_skill_[a-z]+_1$/.test(ingredientId) ? { from: 'any boss (random school)', perKill: 1 / BOSS_KILLS_PER_FRAGMENT / SKILL_SCHOOLS.length } : null;

export const sourcesOf = (ingredient: IngredientDef): Sources => ({
	rock: rockYield(ingredient.id),
	monster: best([...rowsOf(FAMILY_DROPS, ingredient.junkId), ...rowsOf(MONSTER_DROPS, ingredient.junkId)]),
	boss: best(rowsOf(BOSS_DROPS, ingredient.junkId)) ?? skillFragmentSource(ingredient.id),
	chest: JUNK_ROLL_IDS.has(ingredient.junkId),
});

/** An ingredient that has no source at all (no rock, monster, boss or chest gives it). */
export const hasSource = (s: Sources): boolean => s.rock > 0 || !!s.monster || !!s.boss || s.chest;

/**
 * The hours of play it takes to collect `qty` units from rocks alone (Infinity when no rock gives it).
 *
 * @formula
 * hours = qty / (rock yield x rocks per hour)
 */
export const hoursByRocks = (ingredientId: string, qty: number): number => {
	const yieldPerRock = rockYield(ingredientId);
	return yieldPerRock > 0 ? qty / (yieldPerRock * ROCKS_PER_HOUR) : Infinity;
};

/**
 * When an ingredient counts as slow to collect for the heaviest craft that needs it: more hours of rocks than this AND more kills than this AND more boss kills than this (a source that does not exist counts as too slow). A boss stands once per
 * boss timer (1.5 h), so 40 boss kills are about 60 hours of timers. Starting points for the balance pass (IDL-410).
 */
export const REACH_SLOW = { rockHours: 168, kills: 1000, bossKills: 40 } as const;

/** What one craft of a recipe eats once every component is traced back to what makes it: the ingredients (crafting bag ids) and the merchant resources, in units. */
export interface RawNeeds {
	ingredients: Map<string, number>;
	resources: Map<string, number>;
}

const MAKERS: ReadonlyMap<string, Recipe> = (() => {
	const map = new Map<string, Recipe>();
	for (const recipe of RECIPES)
		if ('component' in recipe.output && (!map.has(recipe.output.component) || map.get(recipe.output.component)!.legacy))
			map.set(recipe.output.component, recipe);
	return map;
})();

/**
 * One craft of `recipe` in raw terms: a component some recipe makes is replaced by what that recipe eats (per piece it makes), down to the ingredients and the merchant resources.
 * A component that no recipe makes is counted under its own id (an ingredient, or a broken chain that a test can name).
 */
export const rawNeeds = (recipe: Recipe, times = 1, into: RawNeeds = { ingredients: new Map(), resources: new Map() }, depth = 0): RawNeeds => {
	if (depth > 8) return into;
	for (const input of recipe.inputs) {
		if ('resource' in input) {
			into.resources.set(input.resource, (into.resources.get(input.resource) ?? 0) + input.qty * times);
			continue;
		}
		const maker = MAKERS.get(input.component);
		if (maker) rawNeeds(maker, (input.qty * times) / ('component' in maker.output ? maker.output.qty : 1), into, depth + 1);
		else into.ingredients.set(input.component, (into.ingredients.get(input.component) ?? 0) + input.qty * times);
	}
	return into;
};

/** One ingredient a craft needs, with where it comes from and what the heaviest craft that needs it asks. */
export interface ReachRow {
	ingredient: IngredientDef;
	sources: Sources;
	/** The recipe that needs the most of it in one craft (everything traced back to ingredients), and how many units */
	heaviest: { recipe: Recipe; qty: number };
	/** Hours of play to collect `heaviest.qty` from rocks alone (Infinity: no rock gives it) */
	rockHours: number;
	/** Kills of the best monster table to collect it (null: no monster gives it) */
	kills: number | null;
	/** Boss kills of the best boss table to collect it (null: no boss gives it) */
	bossKills: number | null;
	slow: boolean;
}

/**
 * Every ingredient some listed recipe needs (directly or through a component), the slowest first: the table of docs/generated/craft-sim.md. An ingredient with no source at all sorts first (hours and kills both unbounded).
 *
 * @category Economy/Crafting
 * @order 21
 */
export const reachRows = (): ReachRow[] => {
	const heaviest = new Map<string, { recipe: Recipe; qty: number }>();
	for (const recipe of RECIPES) {
		if (recipe.legacy) continue;
		for (const [id, qty] of rawNeeds(recipe).ingredients) if (qty > (heaviest.get(id)?.qty ?? 0)) heaviest.set(id, { recipe, qty });
	}
	const rows: ReachRow[] = [];
	for (const ingredient of INGREDIENTS) {
		const need = heaviest.get(ingredient.id);
		if (!need) continue;
		const sources = sourcesOf(ingredient);
		const rockHours = hoursByRocks(ingredient.id, need.qty);
		const kills = sources.monster ? need.qty / sources.monster.perKill : null;
		const bossKills = sources.boss ? need.qty / sources.boss.perKill : null;
		rows.push({
			ingredient,
			sources,
			heaviest: need,
			rockHours,
			kills,
			bossKills,
			slow: rockHours > REACH_SLOW.rockHours && (kills === null || kills > REACH_SLOW.kills) && (bossKills === null || bossKills > REACH_SLOW.bossKills),
		});
	}
	const more = (a: number, b: number): number => (a === b ? 0 : a > b ? -1 : 1); // larger first, and Infinity is not a NaN difference
	return rows.sort(
		(a, b) =>
			Number(!hasSource(b.sources)) - Number(!hasSource(a.sources)) ||
			Number(b.slow) - Number(a.slow) ||
			more(a.rockHours, b.rockHours) ||
			more(a.kills ?? Infinity, b.kills ?? Infinity),
	);
};
