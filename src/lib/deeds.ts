import { ROCK_TIER_ORDER } from '@/config/rocks';
import { ROSTER_IDS, skillLevelOfXp } from '@/catalog/skillRoster';
import { ACHIEVEMENTS, achievementById, type AchievementCondition, type DeedDef } from '@/catalog/achievements';
import { DEED_BONUS_CAP_PCT, DEED_MILESTONES, milestoneById, type DeedMilestone } from '@/catalog/deedMilestones';
import { RARITIES } from '@/catalog';
import { META } from '@/catalog/monsterMeta';
import { TUTORIAL_PATH } from '@/catalog/tutorial';
import type { LifetimeStats } from '@/lib/offline/stats';
import type { WorldFacts } from '@/lib/worldFacts';

/** Equipment slots a full kit must fill. */
export const KIT_SLOTS = 14;

// Pure maths of the Hall of Deeds (IDL-306): how far a condition is, what tier a deed is on, how many points the claimed tiers are worth. No server and no store imports, so the
// server (what is due, what the report says) and the browser (the window) run the same functions on the same numbers.

/** The numbers the conditions read. All of them come from the ledger or the last accepted save. */
export interface DeedFacts {
	stats: LifetimeStats;
	/** The land and farm of the last accepted save (`worldFacts`); absent on a row from before */
	world?: WorldFacts | null;
	/** Points allocated per attribute, from the server's record */
	attrs?: Record<string, number>;
	/** The average item level of the worn gear, and how many slots hold gear of each rarity or better (out of `KIT_SLOTS`) */
	wornLevel?: number;
	kit?: { uncommon: number; epic: number; legendary: number };
	/** The daily bonus streak (1 to 7) */
	streak?: number;
	castleLevel: number;
	rebirths: number;
	/** The crafting level and the Embers earned over all rebirths (absent on a row from before: 0) */
	craftLevel?: number;
	embers?: number;
	/** The paragon level (absent on a row from before: 0) */
	paragon?: number;
	/** Pets the account owns (absent: 0) */
	pets?: number;
	/** Buildings built, lifetime. The building system has no counter yet, so this is 0 until it reports one. */
	buildings: number;
}

const lastStepId = TUTORIAL_PATH[TUTORIAL_PATH.length - 1]?.id;
export const totalKills = (stats: LifetimeStats): number => Object.values(stats.kills).reduce((sum, n) => sum + n, 0);

/** The bestiary entries filled: monster types with at least `kills` kills. */
export const entriesFilled = (stats: LifetimeStats, kills: number): number => Object.values(stats.kills).filter((n) => n >= kills).length;

/** How far a condition is: the number the player has (`cur`) and the number it needs (`goal`). A yes/no condition reads 0 or 1 of 1. */
export const conditionProgress = (when: AchievementCondition, f: DeedFacts): { cur: number; goal: number } => {
	switch (when.kind) {
		case 'tutorial':
			return { cur: !!lastStepId && f.stats.tutorial.done.includes(lastStepId) ? 1 : 0, goal: 1 };
		case 'tiles':
			return { cur: f.stats.tiles, goal: when.min };
		case 'buildings':
			return { cur: f.buildings, goal: when.min };
		case 'kills':
			return { cur: totalKills(f.stats), goal: when.min };
		case 'chests':
			return { cur: f.stats.chests, goal: when.min };
		case 'rocks':
			return { cur: f.stats.rocks, goal: when.min };
		case 'rocksTier':
			return {
				cur: ROCK_TIER_ORDER.slice(ROCK_TIER_ORDER.indexOf(when.tier)).reduce((sum, tier) => sum + (f.stats.rocksByTier[tier] ?? 0), 0),
				goal: when.min,
			};
		case 'emberCoal':
			return { cur: f.stats.emberCoal, goal: when.min };
		case 'gamble':
			return { cur: when.tag === 'rolls' ? (f.stats.gamble?.rolls ?? 0) : (f.stats.gamble?.tally?.[when.tag] ?? 0), goal: when.min };
		case 'castle':
			return { cur: f.castleLevel, goal: when.level };
		case 'rebirths':
			return { cur: f.rebirths, goal: when.min };
		case 'kill':
			return { cur: f.stats.kills[when.monster] ?? 0, goal: when.min };
		case 'golden':
			return { cur: f.stats.golden, goal: when.min };
		case 'goldPeak':
			return { cur: f.stats.goldPeak, goal: when.min };
		case 'unitsSold':
			return { cur: f.stats.unitsSold, goal: when.min };
		case 'crafted':
			return { cur: f.stats.crafted, goal: when.min };
		case 'flawless':
			return { cur: f.stats.flawless, goal: when.min };
		case 'entries':
			return { cur: entriesFilled(f.stats, when.kills), goal: when.min };
		case 'mastered':
			return { cur: Object.values(f.stats.masteryClaimed).reduce((sum, n) => sum + n, 0), goal: when.min };
		case 'biomeGoals':
			return { cur: Object.values(f.stats.biomeClaimed).reduce((sum, n) => sum + n, 0), goal: when.min };
		case 'biome':
			return { cur: f.world?.biomes.includes(when.biome) ? 1 : 0, goal: 1 };
		case 'cluster':
			return { cur: f.world?.largestGroup[when.biome] ?? 0, goal: when.min };
		case 'animals':
			return {
				cur: when.animal ? (f.world?.animals[when.animal] ?? 0) : Object.values(f.world?.animals ?? {}).reduce((sum, n) => sum + n, 0),
				goal: when.min,
			};
		case 'buildingsIn':
			return { cur: f.world?.buildingsByBiome[when.biome] ?? 0, goal: when.min };
		case 'buildingsMaxed':
			return { cur: f.world?.buildingsMaxed ?? 0, goal: when.min };
		case 'attribute':
			return { cur: f.attrs?.[when.stat] ?? 0, goal: when.min };
		case 'wornLevel':
			return { cur: f.wornLevel ?? 0, goal: when.min };
		case 'kit':
			return { cur: f.kit?.[when.rarity] ?? 0, goal: KIT_SLOTS };
		case 'streak':
			return { cur: f.streak ?? 0, goal: when.min };
		case 'respecs':
			return { cur: f.stats.respecs, goal: when.min };
		case 'bosses':
			return { cur: f.stats.bosses, goal: when.min };
		case 'curiosity':
			return { cur: f.stats.curiosity.includes(when.id) ? 1 : 0, goal: 1 };
		case 'deaths':
			return { cur: Object.values(f.stats.deaths).reduce((sum, n) => sum + n, 0), goal: when.min };
		case 'craftLevel':
			return { cur: f.craftLevel ?? 0, goal: when.min };
		case 'craftedRarity': {
			const floor = RARITIES[when.rarity].order;
			const made = Object.entries(f.stats.craftedRare)
				.filter(([id]) => (RARITIES[id as keyof typeof RARITIES]?.order ?? 0) >= floor)
				.reduce((sum, [, n]) => sum + n, 0);
			return { cur: made, goal: when.min };
		}
		case 'wornRarity':
			return { cur: f.kit?.[when.rarity] ?? 0, goal: when.min };
		case 'paragon':
			return { cur: f.paragon ?? 0, goal: when.min };
		case 'embers':
			return { cur: f.embers ?? 0, goal: when.min };
		case 'income':
			return { cur: f.stats.income[when.resource] ?? 0, goal: when.min };
		case 'skillsLearned': {
			const book = f.stats.skillbook;
			return { cur: ROSTER_IDS.filter((id) => (book.xp[id] ?? 0) > 0 || book.unlocked.includes(id)).length, goal: when.min };
		}
		case 'skillLevels':
			return { cur: ROSTER_IDS.reduce((sum, id) => sum + skillLevelOfXp(f.stats.skillbook.xp[id] ?? 0) - 1, 0), goal: when.min };
		case 'breakthroughs':
			return { cur: ROSTER_IDS.reduce((sum, id) => sum + (f.stats.skillbook.stage[id] ?? 0), 0), goal: when.min };
		case 'skillCores':
			return { cur: f.stats.skillCores, goal: when.min };
		case 'skillFragments':
			return { cur: f.stats.skillFragments, goal: when.min };
		case 'deedsClaimed':
			// a row from before claiming existed (`claimed` null) paid everything earned at once
			return { cur: (f.stats.claimed ?? f.stats.achievements).length, goal: when.min };
		case 'skillsAtLevel':
			return { cur: ROSTER_IDS.filter((id) => skillLevelOfXp(f.stats.skillbook.xp[id] ?? 0) >= when.level).length, goal: when.min };
		case 'bossTypes':
			return { cur: Object.entries(f.stats.kills).filter(([id, kills]) => kills > 0 && META[id]?.tags.includes('Boss')).length, goal: when.min };
		case 'pets':
			return { cur: f.pets ?? 0, goal: when.min };
		case 'manual':
			return { cur: 0, goal: 1 };
	}
};

/** Whether one condition holds for these facts. */
export const conditionHolds = (when: AchievementCondition, f: DeedFacts): boolean => {
	if (when.kind === 'manual') return false;
	const { cur, goal } = conditionProgress(when, f);
	return cur >= goal;
};

/** Where a deed stands for one player. */
export interface DeedState {
	/** Tiers earned (their condition held), and tiers claimed */
	earned: number;
	claimed: number;
	/** Tiers earned and not claimed yet: the Claim button */
	claimable: number;
	/** Every tier of the deed is earned */
	complete: boolean;
	/** The goal of the first tier not earned yet (the last tier's goal when complete), and the player's number towards it */
	goal: number;
	cur: number;
	/** The goal of the tier before it (0 for the first), so a bar can run from there to `goal` */
	from: number;
	/** 0 to 1 along the bar from `from` to `goal` (1 when complete) */
	progress: number;
}

/**
 * The state of a deed: its tiers are the achievements in `tiers`, in order. A tier counts as earned when the ledger recorded it (`earned`) **or** its condition holds now (so the window is right between the server's settles; a manual tier
 * counts only when recorded), and as claimed when it is in `claimed`. Gaps are fine: tiers are judged one by one, and the next goal is the first tier not earned.
 */
export const deedState = (deed: DeedDef, facts: DeedFacts, earned: readonly string[], claimed: readonly string[]): DeedState => {
	let earnedCount = 0;
	let claimedCount = 0;
	let nextIndex = -1;
	deed.tiers.forEach((id, i) => {
		const def = achievementById(id);
		const isEarned = earned.includes(id) || (!!def && conditionHolds(def.when, facts));
		if (isEarned) earnedCount++;
		else if (nextIndex < 0) nextIndex = i;
		if (claimed.includes(id)) claimedCount++;
	});
	const complete = nextIndex < 0;
	const at = achievementById(deed.tiers[complete ? deed.tiers.length - 1 : nextIndex]);
	const before = achievementById(deed.tiers[complete ? deed.tiers.length - 2 : nextIndex - 1] ?? '');
	const now = at ? conditionProgress(at.when, facts) : { cur: 0, goal: 1 };
	const from = !complete && before ? conditionProgress(before.when, facts).goal : 0;
	const span = Math.max(1, now.goal - from);
	return {
		earned: earnedCount,
		claimed: claimedCount,
		claimable: Math.max(0, earnedCount - claimedCount),
		complete,
		goal: now.goal,
		cur: now.cur,
		from,
		progress: complete ? 1 : Math.max(0, Math.min(1, (now.cur - from) / span)),
	};
};

/** Deed points of the claimed tiers: derived from the claimed ids, never stored. */
export const deedPoints = (claimed: readonly string[]): number => claimed.reduce((sum, id) => sum + (achievementById(id)?.rewards.points ?? 0), 0);

/** The points every tier together would give (the total the window shows next to the player's). */
export const TOTAL_DEED_POINTS: number = ACHIEVEMENTS.reduce((sum, a) => sum + (a.rewards.points ?? 0), 0);

/** The permanent deed bonuses on kill rewards, in %. */
export interface DeedBonuses {
	gold: number;
	xp: number;
}

/** Where one milestone stands: reached by claimed points, and claimed (paid, bonus on). */
export interface MilestoneState {
	milestone: DeedMilestone;
	reached: boolean;
	claimed: boolean;
}

/** Every milestone with where it stands for these claimed points and these claimed milestone ids. */
export const milestoneStates = (points: number, claimed: readonly string[]): MilestoneState[] =>
	DEED_MILESTONES.map((milestone) => ({ milestone, reached: points >= milestone.points, claimed: claimed.includes(milestone.id) }));

/** The ids of the milestones that are reached and not claimed yet (the Claim button of the milestone strip), in order. */
export const claimableMilestones = (points: number, claimed: readonly string[]): string[] =>
	milestoneStates(points, claimed)
		.filter((s) => s.reached && !s.claimed)
		.map((s) => s.milestone.id);

/** The first milestone not reached yet (null at the top), for the "next milestone" bar. */
export const nextMilestone = (points: number): DeedMilestone | null => DEED_MILESTONES.find((m) => points < m.points) ?? null;

/**
 * The bonuses the claimed milestones give on kill rewards, each stat cut at `DEED_BONUS_CAP_PCT`. One pure function for the server (`payKill`) and the window.
 *
 * @category Progression/Deeds
 * @order 5
 * @formula
 * bonus[stat] = min(DEED_BONUS_CAP_PCT, sum of the bonus % of the claimed milestones for that stat)
 */
export const deedBonuses = (claimed: readonly string[]): DeedBonuses => {
	const total: DeedBonuses = { gold: 0, xp: 0 };
	for (const id of claimed) {
		const bonus = milestoneById(id)?.bonus;
		if (bonus) total[bonus.stat] += bonus.pct;
	}
	return { gold: Math.min(DEED_BONUS_CAP_PCT, total.gold), xp: Math.min(DEED_BONUS_CAP_PCT, total.xp) };
};

/** What the "Bonus from deeds" line says: the bonuses in force, or the first one on offer. */
export const deedBonusText = (claimed: readonly string[]): string => {
	const b = deedBonuses(claimed);
	const parts = [b.gold > 0 && `+${b.gold}% kill gold`, b.xp > 0 && `+${b.xp}% kill XP`].filter(Boolean);
	return parts.length > 0 ? parts.join(' · ') : 'None yet: claim a milestone';
};
