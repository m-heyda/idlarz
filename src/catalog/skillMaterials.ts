// Skill materials (IDL-359, decided 2026-12-01): the fragments bosses drop and the cores crafting makes of them, the cost of unlocking a skill and breaking it through (Skills v2, IDL-415 to IDL-421). Pure data: no server and no store imports.
// Nothing spends them yet: the skills that eat them come with Skills v2, so for now they are collected and crafted. The ids are append-only (they name keys of the crafting bag).

/** The four schools a fragment belongs to. A boss drops a random school (no link to the biome); a core opens a skill of its own school (the skill roster is assigned to schools in IDL-415). */
export const SKILL_SCHOOLS = ['fire', 'poison', 'arcane', 'body'] as const;
export type SkillSchool = (typeof SKILL_SCHOOLS)[number];

export const SKILL_SCHOOL_LABEL: Readonly<Record<SkillSchool, string>> = { fire: 'Fire', poison: 'Poison', arcane: 'Arcane', body: 'Body' };

/** Tiers of the material: 1 is the fragment, 2 to 4 are cores (2 pieces of a tier craft 1 piece of the next, so a tier 4 core is 8 fragments; IDL-421 lowered it from 3 so the unlock takes about 2 days). Colours follow the other materials (T1 grey, T2 green, T3 blue, T4 purple). */
export const SKILL_MATERIAL_TIERS = [1, 2, 3, 4] as const;
export type SkillMaterialTier = (typeof SKILL_MATERIAL_TIERS)[number];

/** Pieces of one tier that make a piece of the next */
export const SKILL_CRAFT_RATIO = 2;

/** What a skill costs in cores (owner decision): unlocking takes a tier 2 core, breakthrough 1 (skill level 4) a tier 3, breakthrough 2 (level 8) a tier 4. A higher core never stands in for a lower one. */
export const SKILL_CORE_COST = { unlock: 2, breakthrough1: 3, breakthrough2: 4 } as const;

/** The key name of a piece, the part after `junk_` / `ing_` (`skill_fire_1`) */
export const skillMaterialName = (school: SkillSchool, tier: SkillMaterialTier): string => `skill_${school}_${tier}`;

const TIER_NAME: Readonly<Record<SkillMaterialTier, (school: string) => string>> = {
	1: (s) => `${s} Fragment`,
	2: (s) => `${s} Core`,
	3: (s) => `Greater ${s} Core`,
	4: (s) => `Perfect ${s} Core`,
};

export const skillMaterialLabel = (school: SkillSchool, tier: SkillMaterialTier): string => TIER_NAME[tier](SKILL_SCHOOL_LABEL[school]);

/** Every piece, school by school and tier by tier (16) */
export const SKILL_MATERIALS: readonly { school: SkillSchool; tier: SkillMaterialTier; name: string; label: string }[] = SKILL_SCHOOLS.flatMap((school) =>
	SKILL_MATERIAL_TIERS.map((tier) => ({ school, tier, name: skillMaterialName(school, tier), label: skillMaterialLabel(school, tier) })),
);

/**
 * The boss fragment drop. Placeholder numbers until the boss-kill sim (IDL-421): a boss kill gives one fragment of a random school with `chance`, and a kill that would be the `pityAfter`-th without one always gives it (the counter
 * `pityKey` lives with the other pity counters of the save). The tier of the fragment follows the boss's biome (`tierOfBiome`); a tier 4 piece is only ever crafted.
 *
 * @category Loot/Skill materials
 * @order 5
 * @formula
 * fragment  = (boss kill)  chance 0.4, guaranteed when 9 boss kills in a row gave none      school = uniform of 4      tier = tierOfBiome[boss biome]
 * boss kills per fragment = (1 - 0.6^10) / 0.4 = about 2.5
 */
export const SKILL_FRAGMENT = {
	chance: 0.4,
	pityAfter: 10,
	pityKey: 'skillFragment',
	tierOfBiome: {
		plains: 1,
		coast: 1,
		forest: 1,
		hills: 1,
		swamp: 1,
		lake: 2,
		tundra: 2,
		jungle: 2,
		fields: 2,
		orchard: 3,
		blight: 3,
		battlefield: 3,
	} as Readonly<Record<string, SkillMaterialTier>>,
} as const;

/** Boss kills it takes on average to get one fragment (any school): the chance with the pity cut-off */
export const BOSS_KILLS_PER_FRAGMENT: number = (1 - Math.pow(1 - SKILL_FRAGMENT.chance, SKILL_FRAGMENT.pityAfter)) / SKILL_FRAGMENT.chance;

/** The tier (1 to 4) of a crafting bag key that names a skill piece (`ing_skill_fire_2`), or null for any other key */
export const skillPieceTier = (key: string): SkillMaterialTier | null => {
	const m = /^ing_skill_(fire|poison|arcane|body)_([1-4])$/.exec(key);
	return m ? (Number(m[2]) as SkillMaterialTier) : null;
};
