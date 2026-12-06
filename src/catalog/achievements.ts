import { BATCH2_ACHIEVEMENTS, BATCH2_DEEDS } from '@/catalog/achievementsBatch2';
import { BATCH3_TIERS, buildBatch3 } from '@/catalog/achievementsBatch3';
import { BATCH4_ACHIEVEMENTS, BATCH4_DEEDS } from '@/catalog/achievementsBatch4';
import { PARAGON_ACHIEVEMENTS, PARAGON_DEEDS } from '@/catalog/achievementsParagon';
import { SKILL_ACHIEVEMENTS, SKILL_DEEDS } from '@/catalog/achievementsSkills';
import { PET_ACHIEVEMENTS, PET_DEEDS } from '@/catalog/achievementsPets';
import { BATCH5_ACHIEVEMENTS, BATCH5_DEEDS } from '@/catalog/achievementsBatch5';
import { GAMBLING_ACHIEVEMENTS, GAMBLING_DEEDS } from '@/catalog/achievementsGambling';
import { LAVA_ACHIEVEMENTS, LAVA_DEEDS } from '@/catalog/achievementsLava';
import { AVATAR_UNLOCKS } from '@/catalog/avatarUnlocks';
import { withFixedGoal } from '@/catalog/deedGoalFixes';
import { MASTERY_ENTRY_KILLS, TOTAL_MASTERY_TIERS } from '@/catalog/mastery';

// The launch achievements as data (IDL-73, gem amounts IDL-194, decided 2026-11-07). Order is the order of the list in the game. A condition is a plain tag that
// `lib/offline/achievements.ts` checks against numbers the server already holds; nothing here imports the config or the server.

/** What a gambling deed counts: every roll, a face of the wheel, a resource prize or a Royal chest from the slot machine. */
export type GambleTag = 'rolls' | 'bust' | 'scraps' | 'double' | 'triple' | 'jackpot' | 'resource' | 'chest';

/** What has to hold. Each tag reads one number the server owns (lifetime counters, the last accepted save, the rebirth count). */
export type AchievementCondition =
	/** The last step of the starter path is done (skipping the tutorial does not count) */
	| { kind: 'tutorial' }
	/** Tiles bought, lifetime */
	| { kind: 'tiles'; min: number }
	/** Buildings built, lifetime. Dormant until the building system reports a count (the fact reads 0 until then). */
	| { kind: 'buildings'; min: number }
	/** Monsters killed, all types */
	| { kind: 'kills'; min: number }
	| { kind: 'chests'; min: number }
	/** Rocks broken (mining), all kinds */
	| { kind: 'rocks'; min: number }
	/** Rocks of this tier or a better one broken (`common` ... `epic`) */
	| { kind: 'rocksTier'; tier: 'uncommon' | 'rare' | 'epic' | 'legendary'; min: number }
	/** At the Gambling table: rolls made (`rolls`), or results and prizes counted in `LifetimeStats.gamble.tally` (a face: `bust` ... `jackpot`; a prize: `resource`, `chest`) */
	| { kind: 'gamble'; tag: GambleTag; min: number }
	/** Ember Coal found in rocks */
	| { kind: 'emberCoal'; min: number }
	/** The castle has reached this level in the last accepted save */
	| { kind: 'castle'; level: number }
	| { kind: 'rebirths'; min: number }
	/** Kills of one monster type (a catalog id) */
	| { kind: 'kill'; monster: string; min: number }
	/** Golden (lucky) monsters killed */
	| { kind: 'golden'; min: number }
	/** The most gold held at once at an accepted save (`LifetimeStats.goldPeak`) */
	| { kind: 'goldPeak'; min: number }
	/** Resource units sold to the merchant, lifetime */
	| { kind: 'unitsSold'; min: number }
	/** Crafts delivered, lifetime */
	| { kind: 'crafted'; min: number }
	/** Fights won without taking a hit */
	| { kind: 'flawless'; min: number }
	/** Bestiary entries filled: monster types with at least `kills` kills each (the first mastery step, `catalog/mastery.ts`) */
	| { kind: 'entries'; kills: number; min: number }
	/** Bestiary mastery tiers claimed, all monsters together (`LifetimeStats.masteryClaimed`) */
	| { kind: 'mastered'; min: number }
	/** Bestiary biome collection goals claimed, all biomes together (`LifetimeStats.biomeClaimed`) */
	| { kind: 'biomeGoals'; min: number }
	/** The first tile of a biome owned (batch 2) */
	| { kind: 'biome'; biome: string }
	/** The largest connected group of tiles of one biome */
	| { kind: 'cluster'; biome: string; min: number }
	/** Farm animals owned: all kinds together, or one kind */
	| { kind: 'animals'; min: number; animal?: string }
	/** Buildings standing on tiles of one biome (their building's biome), and buildings at the top level */
	| { kind: 'buildingsIn'; biome: string; min: number }
	| { kind: 'buildingsMaxed'; min: number }
	/** Points allocated into one attribute */
	| { kind: 'attribute'; stat: string; min: number }
	/** The average item level of the worn gear */
	| { kind: 'wornLevel'; min: number }
	/** Every equipment slot holds gear of this rarity or better */
	| { kind: 'kit'; rarity: 'uncommon' | 'epic' | 'legendary' }
	/** Days in a row the daily bonus was claimed (the gem shop's streak) */
	| { kind: 'streak'; min: number }
	| { kind: 'respecs'; min: number }
	/** Boss kills */
	| { kind: 'bosses'; min: number }
	/** A one-off event the server recorded (`LifetimeStats.curiosity`) */
	| { kind: 'curiosity'; id: string }
	/** Fights lost, all monsters together (the sum of `LifetimeStats.deaths`) */
	| { kind: 'deaths'; min: number }
	/** The crafting level (from the ledger's crafting XP) */
	| { kind: 'craftLevel'; min: number }
	/** Pieces of gear crafted of this rarity or better (`LifetimeStats.craftedRare`) */
	| { kind: 'craftedRarity'; rarity: 'epic' | 'legendary'; min: number }
	/** Pieces of this rarity or better worn at once (of the 14 slots) */
	| { kind: 'wornRarity'; rarity: 'uncommon' | 'epic' | 'legendary'; min: number }
	/** The paragon level (worked out from the XP: 0 below level 100) */
	| { kind: 'paragon'; min: number }
	/** Embers earned over all rebirths (`prestige.legacyEarned`) */
	| { kind: 'embers'; min: number }
	/** Lifetime income of one resource while playing (`LifetimeStats.income`) */
	| { kind: 'income'; resource: string; min: number }
	/** Skills the account has learned: unlocked with a core or used in a fight (a skill with XP), Heal and Stun included (`LifetimeStats.skillbook`, IDL-424) */
	| { kind: 'skillsLearned'; min: number }
	/** Skill levels gained, summed over all skills: a skill at level 4 counts 3 */
	| { kind: 'skillLevels'; min: number }
	/** Breakthroughs done, summed over all skills (at most 22) */
	| { kind: 'breakthroughs'; min: number }
	/** Skill cores (tier 2 and up) crafted (`LifetimeStats.skillCores`) */
	| { kind: 'skillCores'; min: number }
	/** Skill fragments boss kills have dropped (`LifetimeStats.skillFragments`) */
	| { kind: 'skillFragments'; min: number }
	/** Deed tiers the player has claimed (the Good Deeds ladder) */
	| { kind: 'deedsClaimed'; min: number }
	/** Skills of the roster at this level or higher (`stats.skillbook`) */
	| { kind: 'skillsAtLevel'; level: number; min: number }
	/** Different bosses defeated at least once */
	| { kind: 'bossTypes'; min: number }
	/** Pets the account owns (the ledger's `legacy.pets`) */
	| { kind: 'pets'; min: number }
	/** Never checked by the lazy evaluator: granted by a one-off server step (the early tester by the new chapter reset) */
	| { kind: 'manual' };

/** What an achievement pays. Gems always; an avatar and a title are optional (ids of `catalog/avatars.ts` and the titles, built in IDL-71 and later). */
export interface AchievementRewards {
	gems: number;
	avatarId?: string;
	titleId?: string;
	/** The words of the title when they differ from the achievement's name ("Dragon's Hoard") */
	titleName?: string;
	/** Deed points this tier adds once claimed (the Hall of Deeds total; absent: 0). Placeholder numbers until the balance pass. */
	points?: number;
}

export interface AchievementDef {
	id: string;
	title: string;
	description: string;
	when: AchievementCondition;
	rewards: AchievementRewards;
	/** File name (no extension) in `public/pixel/achievements/`; swapping the art later is changing this string */
	badge: string;
	/** Granted together with another (manual) achievement: the Beta tester comes with the Early tester */
	withAchievement?: string;
	/** The badge is a stand-in until art for this achievement exists */
	badgePlaceholder?: boolean;
}

/**
 * The 12 launch achievements (600 gems in total and 4 avatars, docs/plan/21 section 3) and the Beta tester (200 gems, its own avatar). The server records an achievement once per account when its condition first holds
 * ({@link settleAchievements}) and pays its gems when the player claims it; the two testers are granted by the new chapter reset (and for the accounts that already had the Early tester) instead of being checked. "Rat King defeated" was replaced by the first boss, The Great Auroch.
 * The first one ends where the guided tutorial's starter path ends. Later releases add grind ladders (R6) after these.
 *
 * @title Achievements
 * @category Progression/Achievements
 * @order 0
 * @see settleAchievements, achievementsDue
 */
const BASE_ACHIEVEMENTS: readonly AchievementDef[] = [
	{
		id: 'tutorial',
		title: 'Learned the ropes',
		description: 'Finish the guided tutorial.',
		when: { kind: 'tutorial' },
		badge: 'badge_scroll_check_silver',
		rewards: { gems: 50, points: 5 },
	},
	{
		id: 'first_tile',
		title: 'Landowner',
		description: 'Buy your first tile.',
		when: { kind: 'tiles', min: 1 },
		badge: 'badge_map_flag_bronze',
		rewards: { gems: 50, points: 5 },
	},
	{
		id: 'first_building',
		title: 'Builder',
		description: 'Build your first building.',
		when: { kind: 'buildings', min: 1 },
		badge: 'badge_hammer_bronze',
		rewards: { gems: 50, points: 5 },
	},
	{
		id: 'first_fight',
		title: 'First blood',
		description: 'Win your first fight.',
		when: { kind: 'kills', min: 1 },
		badge: 'badge_sword_shield_bronze',
		rewards: { gems: 50, points: 5 },
	},
	{
		id: 'first_chest',
		title: 'Treasure hunter',
		description: 'Open your first chest.',
		when: { kind: 'chests', min: 1 },
		badge: 'badge_chest_bronze',
		rewards: { gems: 50, points: 5 },
	},
	{
		id: 'castle_2',
		title: 'Growing keep',
		description: 'Upgrade the castle to level 2.',
		when: { kind: 'castle', level: 2 },
		badge: 'badge_tower_silver',
		rewards: { gems: 50, points: 5 },
	},
	{
		id: 'castle_6',
		title: 'Stout walls',
		description: 'Upgrade the castle to level 6.',
		when: { kind: 'castle', level: 6 },
		badge: 'badge_tower_silver',
		rewards: { gems: 75, points: 15 },
	},
	{
		id: 'castle_10',
		title: 'Architect',
		description: 'Upgrade the castle to level 10.',
		when: { kind: 'castle', level: 10 },
		badge: 'badge_castle_10_gold',
		rewards: { gems: 100, avatarId: 'architect', points: 30 },
	},
	{
		id: 'first_rebirth',
		title: 'Reborn',
		description: 'Rebirth for the first time.',
		when: { kind: 'rebirths', min: 1 },
		badge: 'badge_first_rebirth_fire',
		rewards: { gems: 50, avatarId: 'reborn', points: 20 },
	},
	{
		id: 'boss_auroch',
		title: 'Boss slayer',
		description: 'Defeat The Great Auroch.',
		when: { kind: 'kill', monster: 'bossGreatAuroch', min: 1 },
		badge: 'badge_great_auroch_boss',
		rewards: { gems: 50, avatarId: 'boss_slayer', points: 15 },
	},
	{
		id: 'golden_kill',
		title: 'Golden touch',
		description: 'Kill a golden monster.',
		when: { kind: 'golden', min: 1 },
		badge: 'badge_golden_monster_gold',
		rewards: { gems: 50, points: 10 },
	},
	{
		id: 'early_tester', // the id the new chapter reset writes (`EARLY_TESTER` in lib/offline/chapter.ts)
		title: 'Early tester',
		description: 'Played before the new chapter.',
		when: { kind: 'manual' },
		badge: 'badge_early_tester_special',
		rewards: { gems: 100, avatarId: 'early_tester', titleId: 'early-tester', points: 25 },
	},
	{
		id: 'beta_tester', // granted with the Early tester (`withAchievement`): by the reset, and for the accounts that already had it
		title: 'Beta tester',
		description: 'Played in the closed beta.',
		when: { kind: 'manual' },
		withAchievement: 'early_tester',
		badge: 'badge_early_tester_wireframe',
		rewards: { gems: 200, avatarId: 'beta_tester', titleId: 'beta-tester', points: 50 },
	},
	// The tiers of the Hall of Deeds (IDL-306), appended after the launch list. Goals are the mockup's; gems and points are placeholders until the balance pass (IDL-310).
	{
		id: 'slayer_100',
		title: 'Slayer I',
		description: 'Defeat 100 monsters.',
		when: { kind: 'kills', min: 100 },
		badge: 'badge_skull_bronze',
		rewards: { gems: 50, points: 10 },
	},
	{
		id: 'slayer_500',
		title: 'Slayer II',
		description: 'Defeat 500 monsters.',
		when: { kind: 'kills', min: 500 },
		badge: 'badge_skull_bronze',
		rewards: { gems: 75, points: 25 },
	},
	{
		id: 'slayer_2500',
		title: 'Slayer III',
		description: 'Defeat 2,500 monsters.',
		when: { kind: 'kills', min: 2500 },
		badge: 'badge_skull_bronze',
		rewards: { gems: 100, points: 50 },
	},
	{
		id: 'slayer_10000',
		title: 'Slayer IV',
		description: 'Defeat 10,000 monsters.',
		when: { kind: 'kills', min: 10000 },
		badge: 'badge_skull_bronze',
		rewards: { gems: 125, points: 100, titleId: 'slayer', titleName: 'Slayer' },
	},
	{
		id: 'wolfsbane_50',
		title: 'Wolfsbane I',
		description: 'Slay 50 Mossback Wolves.',
		when: { kind: 'kill', monster: 'mossbackWolf', min: 50 },
		badge: 'badge_sword_silver',
		rewards: { gems: 50, points: 5 },
	},
	{
		id: 'wolfsbane_200',
		title: 'Wolfsbane II',
		description: 'Slay 200 Mossback Wolves.',
		when: { kind: 'kill', monster: 'mossbackWolf', min: 200 },
		badge: 'badge_sword_silver',
		rewards: { gems: 75, points: 15 },
	},
	{
		id: 'wolfsbane_1000',
		title: 'Wolfsbane III',
		description: 'Slay 1,000 Mossback Wolves.',
		when: { kind: 'kill', monster: 'mossbackWolf', min: 1000 },
		badge: 'badge_sword_silver',
		rewards: { gems: 100, points: 40, titleId: 'wolfsbane', titleName: 'Wolfsbane' },
	},
	{
		id: 'untouched_1',
		title: 'Untouched I',
		description: 'Win a fight without taking damage.',
		when: { kind: 'flawless', min: 1 },
		badge: 'badge_shield_silver',
		rewards: { gems: 50, points: 5 },
	},
	{
		id: 'untouched_25',
		title: 'Untouched II',
		description: 'Win 25 fights without taking damage.',
		when: { kind: 'flawless', min: 25 },
		badge: 'badge_shield_silver',
		rewards: { gems: 75, points: 20 },
	},
	{
		id: 'untouched_100',
		title: 'Untouched III',
		description: 'Win 100 fights without taking damage.',
		when: { kind: 'flawless', min: 100 },
		badge: 'badge_shield_silver',
		rewards: { gems: 100, points: 50 },
	},
	{
		id: 'landlord_50',
		title: 'Landlord I',
		description: 'Buy 50 tiles.',
		when: { kind: 'tiles', min: 50 },
		badge: 'badge_map_flag_bronze',
		rewards: { gems: 75, points: 5 },
	},
	{
		id: 'landlord_200',
		title: 'Landlord II',
		description: 'Buy 200 tiles.',
		when: { kind: 'tiles', min: 200 },
		badge: 'badge_map_flag_bronze',
		rewards: { gems: 100, points: 15 },
	},
	{
		id: 'landlord_500',
		title: 'Landlord III',
		description: 'Buy 500 tiles.',
		when: { kind: 'tiles', min: 500 },
		badge: 'badge_map_flag_bronze',
		rewards: { gems: 125, points: 40 },
	},
	{
		id: 'landlord_1000',
		title: 'Landlord IV',
		description: 'Buy 1,000 tiles.',
		when: { kind: 'tiles', min: 1000 },
		badge: 'badge_map_flag_bronze',
		rewards: { gems: 150, points: 100, titleId: 'landlord', titleName: 'Landlord' },
	},
	{
		id: 'hoarder_100k',
		title: 'Hoarder I',
		description: 'Hold 100,000 gold at once.',
		when: { kind: 'goldPeak', min: 100_000 },
		badge: 'badge_chest_bronze',
		rewards: { gems: 50, points: 5 },
	},
	{
		id: 'hoarder_1m',
		title: 'Hoarder II',
		description: 'Hold 1,000,000 gold at once.',
		when: { kind: 'goldPeak', min: 1_000_000 },
		badge: 'badge_chest_bronze',
		rewards: { gems: 75, points: 20 },
	},
	{
		id: 'hoarder_10m',
		title: 'Hoarder III',
		description: 'Hold 10,000,000 gold at once.',
		when: { kind: 'goldPeak', min: 10_000_000 },
		badge: 'badge_chest_bronze',
		rewards: { gems: 100, points: 60, titleId: 'hoarder', titleName: 'Hoarder' },
	},
	{
		id: 'market_1m',
		title: 'Market Day I',
		description: 'Sell 1,000,000 resources to the merchant.',
		when: { kind: 'unitsSold', min: 1_000_000 },
		badge: 'badge_star_silver',
		rewards: { gems: 50, points: 5 },
	},
	{
		id: 'market_10m',
		title: 'Market Day II',
		description: 'Sell 10,000,000 resources to the merchant.',
		when: { kind: 'unitsSold', min: 10_000_000 },
		badge: 'badge_star_silver',
		rewards: { gems: 75, points: 20 },
	},
	{
		id: 'market_100m',
		title: 'Market Day III',
		description: 'Sell 100,000,000 resources to the merchant.',
		when: { kind: 'unitsSold', min: 100_000_000 },
		badge: 'badge_star_silver',
		rewards: { gems: 100, points: 60, titleId: 'merchant-prince', titleName: 'Merchant Prince' },
	},
	{
		id: 'smith_100',
		title: 'Apprentice Smith I',
		description: 'Craft 100 items.',
		when: { kind: 'crafted', min: 100 },
		badge: 'badge_hammer_bronze',
		rewards: { gems: 50, points: 5 },
	},
	{
		id: 'smith_1000',
		title: 'Apprentice Smith II',
		description: 'Craft 1,000 items.',
		when: { kind: 'crafted', min: 1000 },
		badge: 'badge_hammer_bronze',
		rewards: { gems: 75, points: 20 },
	},
	{
		id: 'smith_10000',
		title: 'Apprentice Smith III',
		description: 'Craft 10,000 items.',
		when: { kind: 'crafted', min: 10000 },
		badge: 'badge_hammer_bronze',
		rewards: { gems: 100, points: 60, titleId: 'master-smith', titleName: 'Master Smith' },
	},
	{
		id: 'reborn_5',
		title: 'Reborn II',
		description: 'Rebirth 5 times.',
		when: { kind: 'rebirths', min: 5 },
		badge: 'badge_first_rebirth_fire',
		rewards: { gems: 75, points: 50 },
	},
	{
		id: 'reborn_20',
		title: 'Reborn III',
		description: 'Rebirth 20 times.',
		when: { kind: 'rebirths', min: 20 },
		badge: 'badge_first_rebirth_fire',
		rewards: { gems: 100, points: 150, titleId: 'reborn', titleName: 'Reborn' },
	},
	{
		id: 'scholar_5',
		title: 'Scholar I',
		description: 'Fill 5 bestiary entries.',
		when: { kind: 'entries', kills: MASTERY_ENTRY_KILLS, min: 5 },
		badge: 'badge_scroll_check_silver',
		rewards: { gems: 50, points: 5 },
	},
	{
		id: 'scholar_15',
		title: 'Scholar II',
		description: 'Fill 15 bestiary entries.',
		when: { kind: 'entries', kills: MASTERY_ENTRY_KILLS, min: 15 },
		badge: 'badge_scroll_check_silver',
		rewards: { gems: 75, points: 25 },
	},
	{
		id: 'scholar_30',
		title: 'Scholar III',
		description: 'Fill 30 bestiary entries.',
		when: { kind: 'entries', kills: MASTERY_ENTRY_KILLS, min: 30 },
		badge: 'badge_scroll_check_silver',
		rewards: { gems: 100, points: 80 },
	},
	{
		id: 'scholar_50',
		title: 'Loremaster',
		description: 'Fill 50 bestiary entries.',
		when: { kind: 'entries', kills: MASTERY_ENTRY_KILLS, min: 50 },
		badge: 'badge_scroll_check_silver',
		rewards: { gems: 125, points: 120, titleId: 'loremaster' },
	},
	{
		id: 'archivist_10',
		title: 'Archivist I',
		description: 'Claim 10 bestiary mastery tiers.',
		when: { kind: 'mastered', min: 10 },
		badge: 'badge_scroll_check_silver',
		rewards: { gems: 75, points: 15 },
	},
	{
		id: 'archivist_50',
		title: 'Archivist II',
		description: 'Claim 50 bestiary mastery tiers.',
		when: { kind: 'mastered', min: 50 },
		badge: 'badge_scroll_check_silver',
		rewards: { gems: 100, points: 60 },
	},
	{
		id: 'archivist_150',
		title: 'Archivist III',
		description: 'Claim 150 bestiary mastery tiers.',
		when: { kind: 'mastered', min: 150 },
		badge: 'badge_scroll_check_silver',
		rewards: { gems: 125, points: 150 },
	},
	{
		id: 'archivist_300',
		title: 'Archivist IV',
		description: 'Claim 300 bestiary mastery tiers.',
		when: { kind: 'mastered', min: 300 },
		badge: 'badge_scroll_check_silver',
		rewards: { gems: 150, points: 200 },
	},
	{
		id: 'archivist_all',
		title: 'Grand Archivist',
		description: 'Claim every mastery tier of every monster: the Bestiary is complete.',
		when: { kind: 'mastered', min: TOTAL_MASTERY_TIERS },
		badge: 'badge_scroll_check_silver',
		rewards: { gems: 175, points: 120, titleId: 'grand-archivist' },
	},
	{
		id: 'naturalist_1',
		title: 'Field Naturalist I',
		description: 'Claim a biome collection goal in the Bestiary.',
		when: { kind: 'biomeGoals', min: 1 },
		badge: 'badge_scroll_check_silver',
		rewards: { gems: 50, points: 20 },
	},
	{
		id: 'naturalist_12',
		title: 'Field Naturalist II',
		description: 'Claim 12 biome collection goals.',
		when: { kind: 'biomeGoals', min: 12 },
		badge: 'badge_scroll_check_silver',
		rewards: { gems: 75, points: 80 },
	},
	{
		id: 'naturalist_48',
		title: 'Warden of the Wilds',
		description: 'Claim 48 biome collection goals.',
		when: { kind: 'biomeGoals', min: 48 },
		badge: 'badge_scroll_check_silver',
		rewards: { gems: 100, points: 250, titleId: 'warden-of-the-wilds' },
	},
	{
		id: 'naturalist_72',
		title: 'Keeper of the Wilds',
		description: 'Claim every biome collection goal (all six tiers in all twelve biomes).',
		when: { kind: 'biomeGoals', min: 72 },
		badge: 'badge_scroll_check_silver',
		rewards: { gems: 125, points: 300 },
	},
	{
		id: 'archivist_1',
		title: 'First Entry',
		description: 'Claim your first bestiary mastery tier.',
		when: { kind: 'mastered', min: 1 },
		badge: 'badge_scroll_check_silver',
		rewards: { gems: 50, points: 5 },
	},
	{
		id: 'bane_boar',
		title: 'Boar Breaker',
		description: 'Defeat 1,000 Thistle Boars.',
		when: { kind: 'kill', monster: 'thistleBoar', min: 1000 },
		badge: 'badge_skull_bronze',
		rewards: { gems: 50, points: 15, titleId: 'boar-breaker' },
	},
	{
		id: 'bane_wyrm',
		title: 'Wyrmbane',
		description: 'Defeat The Winter Wyrm 10 times.',
		when: { kind: 'kill', monster: 'bossWinterWyrm', min: 10 },
		badge: 'badge_great_auroch_boss',
		rewards: { gems: 50, points: 80, titleId: 'wyrmbane' },
	},
	...BATCH2_ACHIEVEMENTS,
	...buildBatch3(),
	...BATCH4_ACHIEVEMENTS,
	...PARAGON_ACHIEVEMENTS,
	...SKILL_ACHIEVEMENTS,
	...PET_ACHIEVEMENTS,
	...BATCH5_ACHIEVEMENTS,
	{
		id: 'castle_15',
		title: 'Grand Architect',
		description: 'Upgrade the castle to level 15 (the Castle Expansion in the Ember shop lifts the cap past level 10).',
		when: { kind: 'castle', level: 15 },
		badge: 'badge_castle_15_gold',
		rewards: { gems: 125, points: 40 },
	},
	...GAMBLING_ACHIEVEMENTS,
	...LAVA_ACHIEVEMENTS,
];

/**
 * The avatar expansion hangs its face and a title on shipped achievements (`catalog/avatarUnlocks.ts`): the achievement keeps its id, goal and gems; only `rewards.avatarId` (and `titleId` / `titleName` when it has none) is added, so the toast and the Hall of Deeds
 * name the reward. The real gate stays `AvatarInfo.unlockedBy`. An achievement that already names an avatar or a title keeps it.
 *
 * @category Progression/Avatars
 * @order 6
 */
export const ACHIEVEMENTS: readonly AchievementDef[] = BASE_ACHIEVEMENTS.map((base) => {
	const def = withFixedGoal(base);
	const unlock = AVATAR_UNLOCKS.find((u) => u.achievement === def.id);
	if (!unlock) return def;
	const title = !def.rewards.titleId && unlock.title ? { titleId: unlock.title.id, titleName: unlock.title.name } : {};
	return { ...def, rewards: { ...def.rewards, ...(def.rewards.avatarId ? {} : { avatarId: unlock.id }), ...title } };
});

export const achievementById = (id: string): AchievementDef | undefined => ACHIEVEMENTS.find((a) => a.id === id);

/**
 * The Hall of Deeds (IDL-306): the achievements grouped into tiered deeds, in the order of the list. Every achievement above belongs to exactly one deed. The launch single-goal ones are deeds of their own (their ids and rewards are
 * unchanged, so a ledger that earned or claimed one reads exactly as before); the castle and rebirth ones become tiers of a longer deed. The tiers are the mockup's nine deeds, with placeholder rewards (balance pass: IDL-310).
 *
 * @title Deeds
 * @category Progression/Deeds
 * @order 0
 * @see deedState, deedPoints
 */
export const DEEDS: readonly DeedDef[] = [
	{
		id: 'slayer',
		title: 'Slayer',
		description: 'Defeat monsters of any kind.',
		category: 'combat',
		tags: ['kills'],
		badge: 'badge_skull_bronze',
		lore: 'Every blade grows dull before its wielder does. Count the fallen and the realm will remember you.',
		how: 'Any kill counts, including auto-fights while you are away.',
		tiers: ['slayer_100', 'slayer_500', 'slayer_2500', 'slayer_10000', ...BATCH3_TIERS.slayer],
	},
	{
		id: 'wolfsbane',
		title: 'Wolfsbane',
		description: 'Slay Mossback Wolves.',
		category: 'combat',
		tags: ['kills', 'forest'],
		badge: 'badge_sword_silver',
		lore: 'The forests east of your keep howl at night. Make them quiet.',
		how: 'Wolves roam forest tiles. Send your hero to a forest tile and let the fight run.',
		tiers: ['wolfsbane_50', 'wolfsbane_200', 'wolfsbane_1000', ...BATCH3_TIERS.wolfsbane],
	},
	{
		id: 'untouched',
		title: 'Untouched',
		description: 'Win a fight without taking damage.',
		category: 'combat',
		tags: ['fights'],
		badge: 'badge_shield_silver',
		lore: 'Armor is for those who get hit.',
		how: 'High dodge, or killing before the first enemy swing, both count.',
		tiers: ['untouched_1', 'untouched_25', 'untouched_100', ...BATCH3_TIERS.untouched],
	},
	{
		id: 'first_blood',
		title: 'First blood',
		description: 'Win your first fight.',
		category: 'combat',
		tags: ['kills'],
		badge: 'badge_sword_shield_bronze',
		lore: 'Everyone starts somewhere.',
		how: 'Click a monster on the map.',
		tiers: ['first_fight'],
	},
	{
		id: 'boss_slayer',
		title: 'Boss slayer',
		description: 'Defeat The Great Auroch.',
		category: 'combat',
		tags: ['boss'],
		badge: 'badge_great_auroch_boss',
		lore: 'The first great beast of the realm.',
		how: 'Find The Great Auroch on the map and win.',
		tiers: ['boss_auroch'],
	},
	{
		id: 'golden_touch',
		title: 'Golden touch',
		description: 'Kill a golden monster.',
		category: 'combat',
		tags: ['kills', 'golden'],
		badge: 'badge_golden_monster_gold',
		lore: 'Rare, shiny and worth the swing.',
		how: 'Golden monsters appear now and then among the others.',
		tiers: ['golden_kill', ...BATCH3_TIERS.golden_touch],
	},
	{
		id: 'landlord',
		title: 'Landlord',
		description: 'Own tiles.',
		category: 'realm',
		tags: ['tiles'],
		badge: 'badge_map_flag_bronze',
		lore: 'A realm is just land that agreed to be yours.',
		how: 'Buy any tile from the map. Rebirths keep this count.',
		tiers: ['first_tile', 'landlord_50', 'landlord_200', 'landlord_500', 'landlord_1000'],
	},
	{
		id: 'builder',
		title: 'Builder',
		description: 'Build your first building.',
		category: 'realm',
		tags: ['buildings'],
		badge: 'badge_hammer_bronze',
		lore: 'Stone on stone.',
		how: 'Put a building on an owned tile.',
		tiers: ['first_building'],
	},
	{
		id: 'castle',
		title: 'Castle',
		description: 'Upgrade the castle.',
		category: 'realm',
		tags: ['castle'],
		badge: 'badge_tower_silver',
		lore: 'The keep is the heart of the realm.',
		how: 'Upgrade the castle from its window.',
		tiers: ['castle_2', 'castle_6', 'castle_10', 'castle_15'],
	},
	{
		id: 'treasure_hunter',
		title: 'Treasure hunter',
		description: 'Open your first chest.',
		category: 'realm',
		tags: ['chests'],
		badge: 'badge_chest_bronze',
		lore: 'X marks the spot.',
		how: 'Open a chest standing on the map.',
		tiers: ['first_chest'],
	},
	{
		id: 'hoarder',
		title: 'Hoarder',
		description: 'Hold gold at one time.',
		category: 'economy',
		tags: ['gold'],
		badge: 'badge_chest_bronze',
		lore: 'Dragons had the right idea.',
		how: 'Your purse at any moment, not total earned. Selling resources is the fastest way.',
		tiers: ['hoarder_100k', 'hoarder_1m', 'hoarder_10m', ...BATCH3_TIERS.hoarder],
	},
	{
		id: 'market',
		title: 'Market Day',
		description: 'Sell resources to the merchant.',
		category: 'economy',
		tags: ['merchant'],
		badge: 'badge_star_silver',
		lore: 'He will always take it. The price is the question.',
		how: 'Counts units sold, any resource. Use the trade ticket with Max to move stock in bulk.',
		tiers: ['market_1m', 'market_10m', 'market_100m', ...BATCH3_TIERS.market],
	},
	{
		id: 'smith',
		title: 'Apprentice Smith',
		description: 'Craft items.',
		category: 'craft',
		tags: ['crafting'],
		badge: 'badge_hammer_bronze',
		lore: 'Ten thousand vials before the first potion worth drinking.',
		how: 'Every crafted unit counts, components included.',
		tiers: ['smith_100', 'smith_1000', 'smith_10000', ...BATCH3_TIERS.smith],
	},
	{
		id: 'reborn',
		title: 'Reborn',
		description: 'Complete a rebirth.',
		category: 'rebirth',
		tags: ['rebirth'],
		badge: 'badge_first_rebirth_fire',
		lore: 'The realm ends. You do not.',
		how: 'Rebirth is offered from level 40. You keep deeds, bestiary and merchant upgrades.',
		tiers: ['first_rebirth', 'reborn_5', 'reborn_20', ...BATCH3_TIERS.reborn],
	},
	{
		id: 'scholar',
		title: 'Scholar',
		description: 'Fill bestiary entries.',
		category: 'bestiary',
		tags: ['bestiary'],
		badge: 'badge_scroll_check_silver',
		lore: 'Know a thing and it is half beaten.',
		how: 'An entry counts as filled when its first mastery step is reached. See the Bestiary.',
		tiers: ['scholar_5', 'scholar_15', 'scholar_30', 'scholar_50'],
	},
	{
		id: 'archivist',
		title: 'Archivist',
		description: 'Claim bestiary mastery tiers.',
		category: 'bestiary',
		tags: ['bestiary', 'mastery'],
		badge: 'badge_scroll_check_silver',
		lore: 'Every tier is a page. The book is long and the monsters keep writing it.',
		how: 'Reach a mastery tier of a monster (10, 100, 500, 2,500, 5,000 and 10,000 kills; a boss at 1, 5, 25, 100, 250 and 500) and press Claim in the Bestiary.',
		tiers: ['archivist_1', 'archivist_10', 'archivist_50', 'archivist_150', 'archivist_300', 'archivist_all'],
	},
	{
		id: 'boar_breaker',
		title: 'Boar Breaker',
		description: 'Defeat 1,000 Thistle Boars.',
		category: 'bestiary',
		tags: ['bestiary', 'kills'],
		badge: 'badge_skull_bronze',
		lore: 'Every farmer in the valley owes you a fence.',
		how: 'Defeat Thistle Boars. Gives a title.',
		tiers: ['bane_boar'],
	},
	{
		id: 'wyrmbane',
		title: 'Wyrmbane',
		description: 'Defeat The Winter Wyrm 10 times.',
		category: 'bestiary',
		tags: ['bestiary', 'kills'],
		badge: 'badge_great_auroch_boss',
		lore: 'Winter outlasts everyone, except you.',
		how: 'Defeat The Winter Wyrm, the tundra boss. Gives a title.',
		tiers: ['bane_wyrm'],
	},
	{
		id: 'naturalist',
		title: 'Field Naturalist',
		description: 'Complete the Bestiary collection goals of the biomes.',
		category: 'bestiary',
		tags: ['bestiary', 'mastery'],
		badge: 'badge_scroll_check_silver',
		lore: 'Not one wolf, but every wolf, and the stag, and the very large thing in the lake.',
		how: 'A biome goal needs every monster of the biome, its boss included, at the same mastery tier. Claim it in the Bestiary for a bonus against all of them.',
		tiers: ['naturalist_1', 'naturalist_12', 'naturalist_48', 'naturalist_72'],
	},
	{
		id: 'ropes',
		title: 'Learned the ropes',
		description: 'Finish the guided tutorial.',
		category: 'special',
		tags: ['tutorial'],
		badge: 'badge_scroll_check_silver',
		lore: 'Every legend reads the instructions once.',
		how: 'Follow the starter path.',
		tiers: ['tutorial'],
	},
	{
		id: 'early_tester',
		title: 'Early tester',
		description: 'Played before the new chapter.',
		category: 'special',
		tags: ['tester'],
		badge: 'badge_early_tester_special',
		lore: 'You were here first.',
		how: 'Granted to the players of the old chapter.',
		tiers: ['early_tester'],
	},
	{
		id: 'beta_tester',
		title: 'Beta tester',
		description: 'Played in the closed beta.',
		category: 'special',
		tags: ['tester'],
		badge: 'badge_early_tester_wireframe',
		lore: 'You broke it so it could be fixed.',
		how: 'Granted to the players of the closed beta.',
		tiers: ['beta_tester'],
	},
	// the tiers batch 3 appends to the deeds of batch 2
	...BATCH2_DEEDS.map((d) => ({ ...d, tiers: [...d.tiers, ...(BATCH3_TIERS[d.id] ?? [])] })),
	...BATCH4_DEEDS,
	...PARAGON_DEEDS,
	...SKILL_DEEDS,
	...PET_DEEDS,
	...BATCH5_DEEDS,
	...GAMBLING_DEEDS,
	...LAVA_DEEDS,
];

export const deedById = (id: string): DeedDef | undefined => DEEDS.find((d) => d.id === id);

/** The deed an achievement id is a tier of (every id is one). */
export const deedOfAchievement = (achievementId: string): DeedDef | undefined => DEEDS.find((d) => d.tiers.includes(achievementId));

/** The groups of the Hall of Deeds window. */
export type DeedCategory = 'combat' | 'realm' | 'economy' | 'craft' | 'bestiary' | 'rebirth' | 'special' | 'gear' | 'hero' | 'farm' | 'explorer' | 'fun';

/**
 * A deed groups the tiers of one goal for the Hall of Deeds (Slayer: 100 / 500 / 2.5K / 10K kills). **Each tier is an ordinary achievement** (`tiers` lists their ids in order), so earning, claiming, the ledger and
 * `player_achievements` work per tier exactly as they did for the flat list, and every id that shipped keeps meaning what it meant (a legacy single-goal achievement is a deed with one tier).
 */
export interface DeedDef {
	id: string;
	title: string;
	description: string;
	category: DeedCategory;
	tags: readonly string[];
	/** File name of the badge shown on the deed (`public/pixel/achievements/`) */
	badge: string;
	/** The paper panel: a line of flavour and how to make progress */
	lore: string;
	how: string;
	/** Achievement ids, easiest first. Append new tiers at the end, never reorder (a stored id keeps its place). */
	tiers: readonly string[];
}

/** What the list shows for an achievement the player has not earned: nothing but its place. */
export const LOCKED_LABEL = '???';
