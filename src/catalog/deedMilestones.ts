// The deed point milestones of the Hall of Deeds (IDL-321, decided in IDL-310: points are a score plus milestone rewards; nothing is spent). Pure data: no server and no store imports.

/** What a milestone's bonus changes: the gold or the XP a kill pays (the server applies it in `payKill`, next to the Bestiary mastery bonuses). */
export type DeedBonusStat = 'gold' | 'xp';

export interface DeedMilestone {
	/** `dm_<points>`; append-only, an id that shipped keeps its meaning */
	id: string;
	/** Claimed deed points that open it */
	points: number;
	/** Gems the Claim button pays (once) */
	gems: number;
	/** A permanent bonus that is on from the claim, in % */
	bonus?: { stat: DeedBonusStat; pct: number };
	/** A title the claim unlocks (IDL-424): `id` is stored on the profile like any achievement title, `name` is what is drawn by the nickname. Append-only like the milestone id. */
	title?: { id: string; name: string };
}

/** Each stat of the deed bonus is cut at this (percent), however many milestones are claimed. Placeholder numbers until the balance pass (IDL-275). */
export const DEED_BONUS_CAP_PCT = 5;

/**
 * The milestones, by claimed deed points (all tiers together are worth `TOTAL_DEED_POINTS` in `src/lib/deeds.ts`, which grows with every new deed). Each pays gems once on Claim and switches on a small permanent bonus on kill gold or kill XP; the bonuses add up (+5% gold and +5% XP at the top, exactly at `DEED_BONUS_CAP_PCT`).
 * Points count only after their tier was claimed, so a milestone is reached by claiming, and a milestone is claimed on its own button or by Claim all. The numbers are placeholders for the balance pass.
 *
 * @title Deed milestones
 * @category Progression/Deeds
 * @order 4
 */
export const DEED_MILESTONES: readonly DeedMilestone[] = [
	{ id: 'dm_50', points: 50, gems: 25, bonus: { stat: 'gold', pct: 1 } },
	{ id: 'dm_150', points: 150, gems: 50, bonus: { stat: 'xp', pct: 1 } },
	{ id: 'dm_300', points: 300, gems: 75, bonus: { stat: 'gold', pct: 1 } },
	{ id: 'dm_600', points: 600, gems: 100, bonus: { stat: 'xp', pct: 1 } },
	{ id: 'dm_1000', points: 1000, gems: 150, bonus: { stat: 'gold', pct: 1 }, title: { id: 'deeds-hunter', name: 'Deedhunter' } },
	{ id: 'dm_1500', points: 1500, gems: 200, bonus: { stat: 'xp', pct: 1 } },
	{ id: 'dm_2250', points: 2250, gems: 300, bonus: { stat: 'gold', pct: 1 }, title: { id: 'deeds-recorder', name: 'Record Keeper' } },
	{ id: 'dm_3000', points: 3000, gems: 500, bonus: { stat: 'xp', pct: 1 } },
	{ id: 'dm_4500', points: 4500, gems: 600, bonus: { stat: 'gold', pct: 1 }, title: { id: 'deeds-regular', name: 'Hall Regular' } },
	{ id: 'dm_6000', points: 6000, gems: 800, bonus: { stat: 'xp', pct: 1 }, title: { id: 'deeds-master', name: 'Deed Master' } },
	// IDL-424: above 6,000 the bonus is at its cap, so these pay gems only (no new power). Appended as the total of deed points grows; the last one sits at about 85 % of it.
	{ id: 'dm_7500', points: 7500, gems: 400 },
	{ id: 'dm_9000', points: 9000, gems: 450, title: { id: 'deeds-chronicler', name: 'Chronicler' } },
	{ id: 'dm_11000', points: 11000, gems: 500 },
	{ id: 'dm_13000', points: 13000, gems: 600, title: { id: 'deeds-legend', name: 'Legend of the Hall' } },
	{ id: 'dm_15500', points: 15500, gems: 750 },
	{ id: 'dm_16500', points: 16500, gems: 850, title: { id: 'deeds-keeper', name: 'Keeper of Deeds' } },
	{ id: 'dm_18000', points: 18000, gems: 900 },
	{ id: 'dm_19000', points: 19000, gems: 1000, title: { id: 'deeds-lord', name: 'Deedlord' } }, // with the 0.9.11 deeds the total is about 22,500
];

export const milestoneById = (id: string): DeedMilestone | undefined => DEED_MILESTONES.find((m) => m.id === id);

/** True for an id that names a milestone (the Claim request carries tier ids and milestone ids in the same field). */
export const isMilestoneId = (id: string): boolean => id.startsWith('dm_');
