import type { AchievementDef, DeedDef, GambleTag } from './achievements';
import { createDeedBuilder, ROMAN } from './deedBuilder';

// The Gambling table's deeds (IDL-205, 0.9.14): the first roll, the jackpots, and tiers for the slot machine's results and prizes (rolls made, busts, golden reels, resource prizes, Royal chests). Appended after every earlier achievement (never reordered). Each waits for a moment or a count only the server's gamble step records (`GAMBLE_CURIOSITIES`,
// `lib/offline/curiosity.ts`, and `LifetimeStats.gamble`), so the browser cannot claim one. The gems are the usual deed gems for a first tier; the table itself never pays or takes gems.

const { out, deed } = createDeedBuilder();

deed(
	'first_wager',
	'First Wager',
	'Roll the dice at the Gambling table.',
	'fun',
	['gambling'],
	'star_silver',
	'The merchant smiles. The house always does.',
	'Open the merchant, pick a stake on the Gambling tab and roll.',
	[{ suffix: '', id: 'gamble_first_roll', when: { kind: 'curiosity', id: 'gamble_first' }, text: 'Roll at the Gambling table once.', points: 5 }],
);
deed(
	'jackpot',
	'Jackpot!',
	'Hit the jackpot at the Gambling table.',
	'fun',
	['gambling'],
	'star_silver',
	'Ten times the stake, and the whole tavern heard it.',
	'One roll in two hundred lands three chests on the reels and pays ten times the stake.',
	[
		{ suffix: 'I', id: 'gamble_jackpot', when: { kind: 'curiosity', id: 'gamble_jackpot' }, text: 'Land the jackpot at the Gambling table.', points: 15 },
		{ suffix: 'II', id: 'gamble_jackpot_3', when: { kind: 'gamble', tag: 'jackpot', min: 3 }, text: 'Land the jackpot 3 times.', points: 40 },
		{ suffix: 'III', id: 'gamble_jackpot_10', when: { kind: 'gamble', tag: 'jackpot', min: 10 }, text: 'Land the jackpot 10 times.', points: 120 },
	],
);

type Tier = { goal: number; id: string; points: number };
const tiers = (list: Tier[], tag: GambleTag, text: (goal: number) => string) =>
	list.map((t, i) => ({ suffix: ROMAN[i], id: t.id, when: { kind: 'gamble' as const, tag, min: t.goal }, text: text(t.goal), points: t.points }));

deed(
	'regular_at_the_table',
	'Regular at the Table',
	'Pull the lever again and again.',
	'fun',
	['gambling'],
	'star_silver',
	'The merchant knows your name, and your favourite stool.',
	'Every roll of the slot machine counts, win or lose.',
	tiers(
		[
			{ goal: 10, id: 'gamble_rolls_10', points: 10 },
			{ goal: 100, id: 'gamble_rolls_100', points: 30 },
			{ goal: 500, id: 'gamble_rolls_500', points: 80 },
			{ goal: 2000, id: 'gamble_rolls_2000', points: 200 },
		],
		'rolls',
		(g) => `Roll at the Gambling table ${g} times.`,
	),
);
deed(
	'house_always_wins',
	'The House Always Wins',
	'Go bust at the slot machine.',
	'fun',
	['gambling'],
	'star_silver',
	'Three different pictures. Again.',
	'A Bust is three different symbols on the reels: the merchant keeps the stake.',
	tiers(
		[
			{ goal: 10, id: 'gamble_bust_10', points: 10 },
			{ goal: 100, id: 'gamble_bust_100', points: 40 },
			{ goal: 500, id: 'gamble_bust_500', points: 100 },
		],
		'bust',
		(g) => `Go bust ${g} times.`,
	),
);
deed(
	'golden_reels',
	'Golden Reels',
	'Line up three gold coins.',
	'fun',
	['gambling'],
	'star_silver',
	'Clink, clink, clink.',
	'Three gold on the reels is a Triple: three times the stake in gold.',
	tiers(
		[
			{ goal: 1, id: 'gamble_triple_1', points: 10 },
			{ goal: 10, id: 'gamble_triple_10', points: 40 },
			{ goal: 50, id: 'gamble_triple_50', points: 120 },
		],
		'triple',
		(g) => (g === 1 ? 'Land a Triple (three gold).' : `Land ${g} Triples.`),
	),
);
deed(
	'reel_harvest',
	'Reel Harvest',
	'Win resources at the slot machine.',
	'fun',
	['gambling'],
	'star_silver',
	'Who knew planks could fall out of a machine?',
	'Three of wood, stone, coal or food pays twice the stake, in that resource.',
	tiers(
		[
			{ goal: 5, id: 'gamble_resource_5', points: 10 },
			{ goal: 25, id: 'gamble_resource_25', points: 40 },
			{ goal: 100, id: 'gamble_resource_100', points: 100 },
		],
		'resource',
		(g) => `Win a resource prize ${g} times.`,
	),
);
deed(
	'max_bet',
	'Max Bet',
	'Win a Royal chest from the slot machine.',
	'fun',
	['gambling'],
	'star_silver',
	'Only the boldest stake opens the royal vault.',
	'A Jackpot with a stake of at least half the largest stake adds a Royal chest to your bag.',
	tiers(
		[
			{ goal: 1, id: 'gamble_chest_1', points: 30 },
			{ goal: 3, id: 'gamble_chest_3', points: 90 },
		],
		'chest',
		(g) => (g === 1 ? 'Win a Royal chest at the Gambling table.' : `Win ${g} Royal chests at the Gambling table.`),
	),
);

export const GAMBLING_ACHIEVEMENTS: readonly AchievementDef[] = out.achievements;
export const GAMBLING_DEEDS: readonly DeedDef[] = out.deeds;
