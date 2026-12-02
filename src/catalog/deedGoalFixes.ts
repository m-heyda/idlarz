import type { AchievementDef } from './achievements';

// Deed tiers whose first goal could never be reached in the game (IDL-424 follow-up, found in a reachability audit against the real caps: 44 animals of a kind, 176 animals in all, 9 buildings in a biome, spawn rates for kills and rocks).
// Their ids, titles, gems and points are unchanged, so every ledger that earned or claimed one reads exactly as before; only the goal is lowered to a number the game allows (a changed number is a save-compatible change). `src/catalog/deedCaps.ts` holds the caps and
// `tests/server/deedReach.test.ts` fails when any tier asks for more than its cap.

export interface GoalFix {
	/** The new goal (the `min` of the condition, or the `level` of a castle deed) */
	goal: number;
	/** The new description when replacing the old number in it is not enough */
	text?: string;
}

const n = (value: number): string => value.toLocaleString('en-US');

/**
 * Achievement id to its new goal. Tiers that moved:
 * - the farm: a pen holds 44 of a kind (12 + 8 Pen Expansion levels x 4) and 176 in all, and a biome holds 9 buildings (4 Producers, 4 Extractors, 1 Idol);
 * - the grinds that the spawn rate bounds (a normal monster every 5 to 10 minutes, a boss every 30 to 90 minutes, rocks every 7 to 15 minutes): Slayer, Bossbane, Golden touch, Wolfsbane, the rock kinds and Ember Coal;
 * - the Bestiary: a tier 4 mastery of every monster is about 150,000 kills, so the last two Archivist tiers and the last two Naturalist tiers now ask for what about a year of the best spawn rate pays;
 * - the Ember total (about 2 million after a hundred rebirths).
 *
 * @category Progression/Deeds
 * @order 8
 */
export const DEED_GOAL_FIXES: Readonly<Record<string, GoalFix>> = {
	farm_200: { goal: 176 },
	farm_chicken_50: { goal: 44 },
	farm_sheep_50: { goal: 44 },
	farm_pig_50: { goal: 44 },
	farm_cow_50: { goal: 44 },
	build_forest_10: { goal: 9 },
	build_plains_10: { goal: 9 },
	build_hills_10: { goal: 9 },
	build_swamp_10: { goal: 9 },
	build_tundra_10: { goal: 9 },
	build_lake_10: { goal: 9 },
	build_coast_10: { goal: 9 },
	slayer_50000: { goal: 25_000 },
	slayer_250000: { goal: 50_000 },
	slayer_1000000: { goal: 75_000 },
	slayer_5000000: { goal: 100_000 },
	boss_kills_5000: { goal: 3_000 },
	golden_5000: { goal: 2_500 },
	wolfsbane_5000: { goal: 2_000 },
	rocks_crystal_500: { goal: 150 },
	rocks_legend_50: { goal: 30 },
	ember_coal_1000: { goal: 400 },
	embers_5000000: { goal: 1_500_000 },
	embers_50000000: { goal: 3_000_000 },
	archivist_300: { goal: 216 },
	archivist_all: { goal: 240, text: 'Claim 240 bestiary mastery tiers: every monster up to tier 3 and a good part of tier 4.' },
	naturalist_48: { goal: 36 },
	naturalist_72: { goal: 40, text: 'Claim 40 biome collection goals: every biome up to tier 3 and four of them at tier 4.' },
};

/** The condition with its goal replaced (a castle deed keeps its `level`; none of the fixed ones is a castle deed, but the shape is kept whole). */
const withGoal = (when: AchievementDef['when'], goal: number): AchievementDef['when'] => {
	if ('min' in when) return { ...when, min: goal };
	if ('level' in when) return { ...when, level: goal };
	return when;
};

/** The goal an achievement asked for before the fix (the number its description carried). */
const goalOf = (when: AchievementDef['when']): number | null => ('min' in when ? when.min : 'level' in when ? when.level : null);

/** The achievement with the goal of {@link DEED_GOAL_FIXES} applied (any other achievement comes back as it is). */
export const withFixedGoal = (def: AchievementDef): AchievementDef => {
	const fix = DEED_GOAL_FIXES[def.id];
	if (!fix) return def;
	const old = goalOf(def.when);
	const description = fix.text ?? (old === null ? def.description : def.description.replace(new RegExp(`\\b${n(old).replace(/,/g, '\\,')}\\b`), n(fix.goal)));
	return { ...def, when: withGoal(def.when, fix.goal), description };
};
