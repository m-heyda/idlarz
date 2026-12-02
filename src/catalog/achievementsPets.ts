import type { AchievementDef, DeedDef } from './achievements';
import { createDeedBuilder, ROMAN } from './deedBuilder';

// The deeds that open the pets (0.9.11): four ladders, one pet at a tier of each. A pet is granted the moment its tier is earned (not claimed), and also to a player whose counters are already past it (the server checks the earned list, `petsUnlockedBy`).
// Ids are new and appended; the counters are the ones the ledger already keeps (rocks, chests, units sold) plus the number of claimed deeds.

const { out, deed } = createDeedBuilder();

type Tier = { goal: number; id: string; points: number; pet?: string };
const tiers = (kind: 'rocks' | 'chests' | 'unitsSold' | 'deedsClaimed', text: (goal: number) => string, list: Tier[]) =>
	list.map((t, i) => ({
		suffix: ROMAN[i],
		id: t.id,
		when: { kind, min: t.goal } as AchievementDef['when'],
		text: text(t.goal) + (t.pet ? ` Unlocks the ${t.pet}.` : ''),
		points: t.points,
	}));

const n = (value: number): string => value.toLocaleString('en-US');

deed(
	'rockhound',
	'Rockhound',
	'Break the rocks that appear on the map.',
	'economy',
	['rocks', 'pets'],
	'star_silver',
	'Some dogs fetch sticks. This one fetches the whole mountain.',
	'Every rock you break on the map counts, over every rebirth. At 1,000 a Dachshund joins you and breaks rocks for you while you play.',
	tiers('rocks', (g) => `Break ${n(g)} rocks.`, [
		{ goal: 1_000, id: 'rockhound_1000', points: 40, pet: 'Dachshund' },
		{ goal: 3_000, id: 'rockhound_3000', points: 80 },
		{ goal: 7_500, id: 'rockhound_7500', points: 150 },
	]),
);
deed(
	'treasure_seeker',
	'Treasure Seeker',
	'Open the chests that appear on the map.',
	'realm',
	['chests', 'pets'],
	'chest_bronze',
	'A cat knows where the good things are hidden.',
	'Every chest you open counts, over every rebirth. At 3,000 a Cat joins you and opens the chests on the map for you while you play.',
	tiers('chests', (g) => `Open ${n(g)} chests.`, [
		{ goal: 250, id: 'treasure_250', points: 25 },
		{ goal: 1_000, id: 'treasure_1000', points: 50 },
		{ goal: 3_000, id: 'treasure_3000', points: 90, pet: 'Cat' },
		{ goal: 10_000, id: 'treasure_10000', points: 160 },
	]),
);
deed(
	'hoarders_friend',
	"Hoarder's Friend",
	'Sell goods to the merchant.',
	'economy',
	['merchant', 'pets'],
	'chest_bronze',
	'Cheeks full, pockets full, bag empty.',
	'Every unit you sell to the merchant counts, over every rebirth. At 250,000 a Hamster joins you and sells the junk in your bag every few minutes.',
	tiers('unitsSold', (g) => `Sell ${n(g)} units to the merchant.`, [
		{ goal: 25_000, id: 'hoarder_25k', points: 30 },
		{ goal: 250_000, id: 'hoarder_250k', points: 70, pet: 'Hamster' },
	]),
);
deed(
	'good_deeds',
	'Good Deeds',
	'Claim the rewards of your deeds.',
	'special',
	['deeds', 'pets'],
	'star_silver',
	'A rabbit never forgets a good deed. Or a carrot.',
	'Every deed tier you claim in the Hall of Deeds counts. At 25 a Rabbit joins you and claims the ready deeds for you every minute.',
	tiers('deedsClaimed', (g) => `Claim ${n(g)} deed tiers.`, [
		{ goal: 10, id: 'gooddeeds_10', points: 15 },
		{ goal: 25, id: 'gooddeeds_25', points: 40, pet: 'Rabbit' },
		{ goal: 100, id: 'gooddeeds_100', points: 100 },
		{ goal: 250, id: 'gooddeeds_250', points: 200 },
	]),
);

export const PET_ACHIEVEMENTS: AchievementDef[] = out.achievements;
export const PET_DEEDS: DeedDef[] = out.deeds;
