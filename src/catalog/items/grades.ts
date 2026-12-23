import type { EquipmentRarity } from '@/types/game';
import { MAX_ITEM_LEVEL, levelScale } from '../stats';
import { RARITY_ORDER } from '../rarity';

// The grade ladder's grades and what each one is (split out of ladder.ts so reuse.ts can read the windows without an import cycle).

export const GRADES = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'S1', 'S2', 'S3'] as const;
export type Grade = (typeof GRADES)[number];

interface GradeInfo {
	/** Name of the grade in the planning doc */
	label: string;
	/** Relative planning strength (not a stat): 1.0 for G1 up to 20 for G9; a special set's comes from its item level window (`SET_POWER`) */
	index: number;
	/** The item level window the grade can be generated in */
	levels: readonly [number, number];
	/** The material tier (1-5) the grade belongs to, for the code that still reads `tier` */
	tier: 1 | 2 | 3 | 4 | 5;
	/** Rarities a craft of this grade may roll as (the crafting odds, `CRAFT_GEAR`) */
	rarities: readonly EquipmentRarity[];
	/** Rarities a base of this grade may DROP as when it differs from `rarities` (IDL-382): drops reach rare and epic earlier than a craft does. Always a superset of `rarities`. */
	dropRarities?: readonly EquipmentRarity[];
}

/** A special set's grade */
export type SetGrade = 'S1' | 'S2' | 'S3';
export const isSetGrade = (grade: Grade): grade is SetGrade => grade === 'S1' || grade === 'S2' || grade === 'S3';

/**
 * The ladder row a special set is measured against: the Obsidian row (G6), the highest grade that drops (`LIVE_GRADES`). A set piece is as strong as a G6 piece of the same item level times its {@link SET_POWER}, and the merchant treats a worn set piece as G6 (`bestWornGrade`).
 */
export const SET_REFERENCE_GRADE = 'G6' as const;
const REFERENCE = { index: 7, start: 55 } as const;

/**
 * Where the pieces of a special set drop (IDL-39, IDL-44): only from the boss that owns the set (`BOSS_LOOT[biome].setId`), at the boss's level, so the window starts at the lowest level that boss can have and runs to the top.
 * Sunhoney from the Fields boss (46-76), Blightbound from the Blight's (60-92), Ashen Warlord from the Cinder Warlord on the Battlefield (53-100). `tests/loot/bossOwnership.test.ts` checks that each start is its boss's `levels.min`.
 *
 * @category Loot/Items
 * @order 9
 */
export const SET_WINDOW_START: Record<SetGrade, number> = { S1: 46, S2: 53, S3: 60 };

/**
 * How strong a set's pieces are against the reference row (G6) at the same item level, before rarity (set pieces always drop legendary, x1.5) and before the set bonus. Sunhoney and Ashen Warlord are plain G6 power (their bonuses carry them);
 * Blightbound is 10 % above it because its pieces carry only half the armor and max HP of their cell (`S3_DEFENCE` in items/ladder.ts). Tuned 2026-12-11 with the rebirth heroes of `lib/fightSim.ts` against the late bosses: a full set with the
 * Titan Maul turns the steady rebirth-5 hero's 50 % against the Cinder Warlord into 90-100 % (a reward for the boss kills a set takes), while the set's own weapon (a plain ladder weapon) in place of the Maul is the weaker choice: the 14-piece bonus does not make up for it.
 *
 * @category Loot/Items
 * @order 9
 * @formula
 * index(S) = 7 (G6) x levelScale(start(S)) / levelScale(55) x SET_POWER[S]
 * piece(S, L) = G6 piece at L x SET_POWER[S]        for every item level L the set drops at
 */
export const SET_POWER: Record<SetGrade, number> = { S1: 1, S2: 1, S3: 1.1 };

/** The strength index of a set grade (see {@link SET_POWER}): its pieces are authored at the start of their window, so the index brings the G6 row to that level */
function setIndex(grade: SetGrade): number {
	return Math.round(((REFERENCE.index * levelScale(SET_WINDOW_START[grade])) / levelScale(REFERENCE.start)) * SET_POWER[grade] * 100) / 100;
}

export const GRADE_INFO: Record<Grade, GradeInfo> = {
	G1: { label: 'Starter', index: 1, levels: [1, 8], tier: 1, rarities: ['common'] },
	G2: { label: 'Hide', index: 1.6, levels: [9, 18], tier: 1, rarities: ['common', 'uncommon'], dropRarities: ['common', 'uncommon', 'rare'] },
	G3: { label: 'Iron', index: 2.4, levels: [19, 30], tier: 2, rarities: ['uncommon'], dropRarities: ['uncommon', 'rare', 'epic'] },
	G4: { label: 'Steel', index: 3.5, levels: [31, 42], tier: 2, rarities: ['uncommon', 'rare'], dropRarities: ['uncommon', 'rare', 'epic'] },
	G5: { label: 'Knight', index: 5, levels: [43, 54], tier: 3, rarities: ['rare'], dropRarities: ['rare', 'epic'] },
	G6: { label: 'Obsidian', index: 7, levels: [55, 66], tier: 3, rarities: ['rare', 'epic'] },
	G7: { label: 'Runed', index: 10, levels: [67, 78], tier: 4, rarities: ['epic'] },
	G8: { label: 'Ancient', index: 14, levels: [79, 90], tier: 4, rarities: ['epic', 'legendary'] },
	G9: { label: 'Legendary', index: 20, levels: [91, MAX_ITEM_LEVEL], tier: 5, rarities: ['legendary'] },
	S1: { label: 'Sunhoney', index: setIndex('S1'), levels: [SET_WINDOW_START.S1, MAX_ITEM_LEVEL], tier: 5, rarities: ['legendary'] },
	S2: { label: 'Ashen Warlord', index: setIndex('S2'), levels: [SET_WINDOW_START.S2, MAX_ITEM_LEVEL], tier: 5, rarities: ['legendary'] },
	S3: { label: 'Blightbound', index: setIndex('S3'), levels: [SET_WINDOW_START.S3, MAX_ITEM_LEVEL], tier: 5, rarities: ['legendary'] },
};

/**
 * The grade ladder's live grades (IDL-220, IDL-224, IDL-243, IDL-238): G1-G6. Only their items are enabled and so drop; G7-G9 stay disabled or
 * craft-only data (the legendary named weapons wait for the rebirth biomes). The special sets S1-S3 are live too, but only from their bosses ({@link LIVE_SET_GRADES}). Enabling the next grade is adding it here; the loot
 * pools select by the `grade:` tag, never by id. The highest entry is open at the top and takes every rarity (`gradeLevels`,
 * `gradeRarities`), so adding a grade closes the window of the one below.
 *
 * Reachable item levels today are monsters 1-30 plus up to 10 of growth, bosses 15-45 and chests and the shelf up to 31, so G1-G4 are real
 * content, G5 (43-54) comes from the last bosses only, and G6 (55+, the Obsidian set) is not reachable yet.
 *
 * @category Loot/Items
 * @order 5
 * @see gradeLevels, gradeRarities, gradeLegacyItems
 */
export const LIVE_GRADES: readonly Grade[] = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'];

/**
 * The grades whose items exist only for crafting (IDL-152, owner 2026-11-24): G7 (Runed) and G8 (Ancient). Their items are enabled (the Crafting tab can make them) but carry `craftOnly`, so no loot pool but `equipment_craft` ever picks them: nothing drops, the merchant never sells them
 * and boss, chest and monster tables are untouched. G9 and the special sets stay disabled data (the legendaries come through their own recipes). A grade leaves this list by joining `LIVE_GRADES`.
 *
 * @category Loot/Items
 * @order 5
 * @see LIVE_GRADES
 */
export const CRAFT_ONLY_GRADES: readonly Grade[] = ['G7', 'G8'];

/**
 * The special sets whose pieces drop (IDL-39, IDL-44): S1 Sunhoney, S2 Ashen Warlord and S3 Blightbound, each from the one boss that owns it (`BOSS_LOOT`). Their items are enabled, but every general pool leaves the set tags out (`GENERAL_EXCLUDED_TAGS`), so the boss's set table is
 * the only way to get a piece; their windows are {@link SET_WINDOW_START} to 100 and they always drop legendary. A set grade is never the open top of the ladder (`gradeLevels` keeps its own window).
 *
 * @category Loot/Items
 * @order 5
 * @see SET_WINDOW_START, SET_POWER
 */
export const LIVE_SET_GRADES: readonly SetGrade[] = ['S1', 'S2', 'S3'];

/** What a grade's items are: live grades (and the live set grades) are plain enabled items, craft-only grades are enabled with `craftOnly`, the rest stay disabled data. */
export const gradeAvailability = (grade: Grade): { enabled: boolean; craftOnly?: true } =>
	LIVE_GRADES.includes(grade) || (isSetGrade(grade) && LIVE_SET_GRADES.includes(grade))
		? { enabled: true }
		: CRAFT_ONLY_GRADES.includes(grade)
			? { enabled: true, craftOnly: true }
			: { enabled: false };

/** The grade an item belongs to, read from its `grade:G3` tag (undefined for the pieces outside the ladder) */
export const gradeOfItem = (item: { tags?: readonly string[] }): Grade | undefined => {
	const tag = item.tags?.find((t) => t.startsWith('grade:'));
	const grade = tag?.slice('grade:'.length);
	return GRADES.find((g) => g === grade);
};

/** Whether an item is at most `maxGrade`; an item outside the ladder has no grade and passes. */
export const gradeAllowed = (item: { tags?: readonly string[] }, maxGrade: Grade): boolean => {
	const grade = gradeOfItem(item);
	return !grade || GRADES.indexOf(grade) <= GRADES.indexOf(maxGrade);
};

/** The highest grade that is live: while the next one is dark, nothing may be left without an item above it (see `gradeLevels`) */
const topLive = (): Grade => LIVE_GRADES.reduce((top, g) => (GRADES.indexOf(g) > GRADES.indexOf(top) ? g : top), LIVE_GRADES[0]);

/**
 * The item level window an item of this grade is generated in. It is the grade's own window (`GRADE_INFO`), except for the highest
 * live grade, which stays open at the top until the next grade goes live: bosses (levels 15-45), chests and the shelf reach item
 * levels past G3's 30 today, and with the legacy Steel and Obsidian gone from the pool they would have nothing to drop (IDL-243).
 * Enabling the next grade (adding it to `LIVE_GRADES`) closes the window of the one below by itself: with G6 live, G3 ends at item level 30, G4 at 42 and G5 at 54.
 * What a save may hold is wider for a grade that was once open (`gradeOwnedLevels`).
 *
 * @category Loot/Items
 * @order 6
 */
export const gradeLevels = (grade: Grade): readonly [number, number] => {
	const [min, max] = GRADE_INFO[grade].levels;
	return grade === topLive() ? [min, MAX_ITEM_LEVEL] : [min, max];
};

/**
 * The rarities an item of this grade may roll as: the grade's own (`GRADE_INFO`), except for the highest live grade, which takes every
 * rarity until a grade that carries the others is live (today the loot profiles roll common to legendary at item levels 19 and up, and a
 * rolled rarity must find a base). Enabling the next grade narrows the one below to its own rarities by itself.
 *
 * The highest live grade takes every rarity until a grade that carries the others is live.
 *
 * Drops reach rare and epic earlier than crafts do (IDL-382, owner report 2026-11-24: no epic had dropped): `dropRarities` of G2 adds rare, of G3 rare and epic, of G4 and G5 epic. Before, an epic could only drop as an
 * Obsidian (G6) piece, i.e. from item level 55. Crafting keeps the narrower `rarities` (crafting odds, pity and ceilings are tuned on them).
 *
 * @category Loot/Items
 * @order 7
 */
export const gradeRarities = (grade: Grade): readonly EquipmentRarity[] =>
	grade === topLive() ? RARITY_ORDER : (GRADE_INFO[grade].dropRarities ?? GRADE_INFO[grade].rarities);

/** Grades that were the highest live grade at some point, so their pieces were generated at any item level from the window start up, in any rarity (G3, PR 130) */
const WAS_OPEN: readonly Grade[] = ['G3'];

/**
 * The item levels a piece of this grade may have when it is loaded from a save: the generation window (`gradeLevels`), widened to the top for a
 * grade that was once open there (`WAS_OPEN`), so a piece generated while the grade was the highest live one stays valid after the next grade
 * closes its window.
 */
export const gradeOwnedLevels = (grade: Grade): readonly [number, number] =>
	WAS_OPEN.includes(grade) ? [GRADE_INFO[grade].levels[0], MAX_ITEM_LEVEL] : gradeLevels(grade);

/** The rarities a piece of this grade may have when it is loaded from a save (see {@link gradeOwnedLevels}) */
export const gradeOwnedRarities = (grade: Grade): readonly EquipmentRarity[] => (WAS_OPEN.includes(grade) ? RARITY_ORDER : gradeRarities(grade));
