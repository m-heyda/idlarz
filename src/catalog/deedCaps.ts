import { GAMBLE } from '@/config/gamble';
import { ACHIEVEMENTS, type AchievementCondition } from './achievements';
import { FARM, FARM_PEN, FARM_UPGRADES, ANIMALS } from '@/config/farm';
import { LEVELING } from '@/config/character';
import { MONSTER_CATALOG } from './monsters';
import { TOTAL_MASTERY_TIERS } from './mastery';
import { MAX_OWNED_TILES } from '@/utils/world';

// How far every deed condition can go (IDL-424 follow-up). A tier whose goal is above this can never be earned, so `tests/server/deedReach.test.ts` fails for it. Two kinds of cap:
// - **hard caps** the game enforces (a pen holds 44 animals of a kind, a hero wears 14 pieces, the daily streak has 7 steps);
// - **practical caps** for the grinds that a spawn timer bounds: what about a year of the best spawn rate (Luck at its floor) can pay. They are generous on purpose: a goal at the cap is a very long project, not an impossible one.

/** Best-case spawns in a year (365 days), from the spawn timers: a normal monster every 600 s (300 s at the Luck floor), a boss every 3,600 s (1,800 s from the 3rd rebirth at the Luck floor), a rock every 900 s (450 s), a chest every 720 s (360 s). */
const YEAR = { monsters: 365 * 288, bosses: 365 * 48, rocks: 365 * 192, chests: 365 * 240 } as const;

/**
 * Largest goal each condition kind may ask for. Computed from the configuration where the game has a number for it, written out where the cap is a rate (documented next to it).
 *
 * @category Progression/Deeds
 * @order 9
 */
export const deedCap = (when: AchievementCondition): number => {
	const animalsOfAKind = FARM.baseCap + FARM_PEN.capPerLevel * FARM_UPGRADES.pen.maxLevel;
	switch (when.kind) {
		case 'animals':
			return when.animal ? animalsOfAKind : animalsOfAKind * ANIMALS.length;
		case 'buildingsIn':
			return 9; // a biome: 4 Producers, 4 Extractors and the Idol
		case 'buildingsMaxed':
			return 120;
		case 'kills':
			return Math.floor(YEAR.monsters); // all kills over a year, 105,120 at the best spawn rate
		case 'kill':
			return when.monster.startsWith('boss') ? 500 : 2_000; // one monster: about a fifth of the spawns of its biome
		case 'bosses':
			return 5_000;
		case 'golden':
			return 3_000; // at most 10% of the normal spawns
		case 'flawless':
		case 'deaths':
			return 100_000;
		case 'rocks':
			return 10_000;
		case 'rocksTier': {
			// the odds of a rock kind at the best Luck, times the 10,000 rocks of the rock cap
			const share = { uncommon: 0.409, rare: 0.111, epic: 0.0169, legendary: 0.0034 }[when.tier];
			return Math.floor(10_000 * share);
		}
		case 'emberCoal':
			return 400;
		case 'gamble':
			return GAMBLE.dailyRolls * 365; // a year of rolls at the daily cap; every face and prize is a share of the rolls
		case 'chests':
			return 40_000;
		case 'embers':
			return 3_000_000; // about 21,000 per rebirth at castle 15 and 10,000 tiles, 100 rebirths
		case 'craftedRarity':
			return when.rarity === 'legendary' ? 100 : 500; // crafts repeat, so the cap is a cost bound, not a recipe count
		case 'mastered':
			return 240; // every monster to tier 3 (216) and a part of tier 4: all six tiers of all monsters is about 150,000 kills
		case 'biomeGoals':
			return 40; // every biome to tier 3 (36) and four of them to tier 4
		case 'entries':
			return MONSTER_CATALOG.filter((m) => m.enabled).length;
		case 'castle':
			return 15;
		case 'kit':
		case 'wornRarity':
			return 14;
		case 'wornLevel':
			return 100;
		case 'streak':
			return 7;
		case 'craftLevel':
			return 80;
		case 'paragon':
			return LEVELING.paragonCap;
		case 'rebirths':
			return 100;
		case 'tiles':
			return MAX_OWNED_TILES;
		case 'attribute':
			return 300;
		case 'skillsLearned':
			return 11;
		case 'skillLevels':
			return 110; // 11 skills x 10 levels
		case 'breakthroughs':
			return 22;
		case 'deedsClaimed':
			return ACHIEVEMENTS.length;
		case 'skillCores':
		case 'skillFragments':
			return 2_000;
		case 'respecs':
		case 'buildings':
		case 'biome':
		case 'curiosity':
		case 'tutorial':
		case 'manual':
		case 'cluster':
		case 'income':
		case 'goldPeak':
		case 'unitsSold':
		case 'crafted':
			return Number.POSITIVE_INFINITY; // bounded by the resource cap or by play time only
	}
	return Number.POSITIVE_INFINITY;
};

/** The numeric goal of a condition (its `min`, or the `level` of a castle deed), or null when it is not a number goal. */
export const goalOfCondition = (when: AchievementCondition): number | null => ('min' in when ? when.min : 'level' in when ? when.level : null);

/** The cap of rocks and the other year counts, for the tests that pin them */
export const DEED_YEAR = YEAR;
export const DEED_MASTERY_TIERS_IN_GAME = TOTAL_MASTERY_TIERS;
