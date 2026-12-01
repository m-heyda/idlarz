import { SKILL_FRAGMENT, SKILL_SCHOOLS, skillMaterialName } from '@/catalog/skillMaterials';
import type { Rng } from '@/lib/rng';

/** What a boss kill's fragment roll gave: the piece for the crafting bag (key to amount, empty on a miss) and the pity counter after it (null for a monster that is not a boss: the counter is not touched). */
export interface FragmentRoll {
	stash: Record<string, number>;
	misses: number | null;
}

/**
 * The skill fragment of a boss kill (IDL-359): `SKILL_FRAGMENT.chance` for one fragment of a random school at the tier of the boss's biome; a kill after `pityAfter - 1` misses always gives it. A normal monster gives nothing and draws
 * no random number. A boss always draws two (the chance and the school), a hit or not, so the number of rolls of a kill never depends on the pity. Drawn last, after every other roll of the kill, so the rest of the loot is unchanged.
 *
 * @category Loot/Skill materials
 * @order 6
 * @formula
 * hit = (misses + 1 >= pityAfter) or (roll < chance)        misses after = hit ? 0 : misses + 1        school = floor(roll2 x 4)
 */
export const rollSkillFragment = (boss: boolean, biome: string, misses: number, rng: Rng): FragmentRoll => {
	if (!boss) return { stash: {}, misses: null };
	const tier = SKILL_FRAGMENT.tierOfBiome[biome] ?? 1;
	const roll = rng();
	const school = SKILL_SCHOOLS[Math.min(SKILL_SCHOOLS.length - 1, Math.floor(rng() * SKILL_SCHOOLS.length))];
	const count = Math.max(0, Math.floor(misses));
	const hit = count + 1 >= SKILL_FRAGMENT.pityAfter || roll < SKILL_FRAGMENT.chance;
	return { stash: hit ? { [`ing_${skillMaterialName(school, tier)}`]: 1 } : {}, misses: hit ? 0 : count + 1 };
};
