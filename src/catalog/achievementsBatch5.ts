import type { AchievementDef, DeedDef } from './achievements';
import { createDeedBuilder, ROMAN } from './deedBuilder';

// 0.9.11 deeds, batch 5: skills, gear, bosses, land and the pets. Every id is new and appended after the earlier batches (never reordered); gems follow the tier position (`tierGems`). They read numbers the ledger already keeps (the skillbook, the worn kit,
// kills per monster, tiles bought, the pets owned), so no counter is new and a player who is already past a goal earns the tier at the next look.

const { out, deed } = createDeedBuilder();

type Tier = { goal: number; id: string; points: number };
const n = (value: number): string => value.toLocaleString('en-US');
const build = (list: Tier[], when: (goal: number) => AchievementDef['when'], text: (goal: number) => string) =>
	list.map((t, i) => ({ suffix: ROMAN[i], id: t.id, when: when(t.goal), text: text(t.goal), points: t.points }));

deed(
	'maxed_out',
	'Maxed Out',
	'Take skills to level 10.',
	'hero',
	['skills'],
	'star_silver',
	'Practice makes a master. A thousand casts make a legend.',
	'A skill is maxed at level 10 (breakthroughs open the last levels). Count the skills you took all the way.',
	build(
		[
			{ goal: 1, id: 'maxed_1', points: 25 },
			{ goal: 3, id: 'maxed_3', points: 60 },
			{ goal: 6, id: 'maxed_6', points: 120 },
			{ goal: 11, id: 'maxed_11', points: 250 },
		],
		(min) => ({ kind: 'skillsAtLevel', level: 10, min }),
		(g) => (g === 1 ? 'Take a skill to level 10.' : `Take ${g} skills to level 10.`),
	),
);
deed(
	'seasoned_caster',
	'Seasoned Caster',
	'Take skills to level 5.',
	'hero',
	['skills'],
	'star_silver',
	'Past the first wall, the spells start to sing.',
	'Level 5 comes after the first breakthrough. Count the skills that got there.',
	build(
		[
			{ goal: 1, id: 'seasoned_1', points: 10 },
			{ goal: 3, id: 'seasoned_3', points: 30 },
			{ goal: 6, id: 'seasoned_6', points: 60 },
			{ goal: 11, id: 'seasoned_11', points: 120 },
		],
		(min) => ({ kind: 'skillsAtLevel', level: 5, min }),
		(g) => (g === 1 ? 'Take a skill to level 5.' : `Take ${g} skills to level 5.`),
	),
);
deed(
	'well_dressed',
	'Well Dressed',
	'Wear gear in every slot.',
	'hero',
	['gear'],
	'star_silver',
	'Even a king should leave the castle dressed.',
	'Count the equipment slots that hold gear of uncommon quality or better (there are 14 slots).',
	build(
		[
			{ goal: 4, id: 'dressed_4', points: 10 },
			{ goal: 8, id: 'dressed_8', points: 25 },
			{ goal: 14, id: 'dressed_14', points: 60 },
		],
		(min) => ({ kind: 'wornRarity', rarity: 'uncommon', min }),
		(g) => `Wear gear of uncommon quality or better in ${g} slots.`,
	),
);
deed(
	'veterans_kit',
	"Veteran's Kit",
	'Wear high level gear.',
	'hero',
	['gear'],
	'star_silver',
	'Every scratch on it is a story.',
	'The average item level of everything you wear.',
	build(
		[
			{ goal: 80, id: 'veteran_80', points: 80 },
			{ goal: 100, id: 'veteran_100', points: 160 },
		],
		(min) => ({ kind: 'wornLevel', min }),
		(g) => `Wear gear with an average item level of ${g}.`,
	),
);
deed(
	'bossbreaker',
	'Bossbreaker',
	'Defeat every kind of boss.',
	'combat',
	['boss'],
	'star_silver',
	'Each one fell differently. You remember all of them.',
	'Count the different bosses you have defeated at least once.',
	build(
		[
			{ goal: 3, id: 'bosstypes_3', points: 20 },
			{ goal: 7, id: 'bosstypes_7', points: 50 },
			{ goal: 14, id: 'bosstypes_14', points: 140 },
		],
		(min) => ({ kind: 'bossTypes', min }),
		(g) => `Defeat ${g} different bosses.`,
	),
);
deed(
	'land_baron',
	'Land Baron',
	'Own a vast kingdom.',
	'realm',
	['tiles'],
	'star_silver',
	'From a single tile to as far as the eye can see.',
	'Tiles you have bought, over every rebirth.',
	build(
		[
			{ goal: 1500, id: 'baron_1500', points: 60 },
			{ goal: 2500, id: 'baron_2500', points: 100 },
			{ goal: 5000, id: 'baron_5000', points: 160 },
			{ goal: 10_000, id: 'baron_10000', points: 260 },
		],
		(min) => ({ kind: 'tiles', min }),
		(g) => `Buy ${n(g)} tiles.`,
	),
);
deed(
	'menagerie',
	'Menagerie',
	'Gather pets.',
	'special',
	['pets'],
	'star_silver',
	'The castle has never been this noisy.',
	'Pets you own: the deed pets (Dachshund, Cat, Hamster, Rabbit) and any special gift.',
	build(
		[
			{ goal: 1, id: 'menagerie_1', points: 10 },
			{ goal: 2, id: 'menagerie_2', points: 25 },
			{ goal: 4, id: 'menagerie_4', points: 60 },
		],
		(min) => ({ kind: 'pets', min }),
		(g) => (g === 1 ? 'Own a pet.' : `Own ${g} pets.`),
	),
);

export const BATCH5_ACHIEVEMENTS: AchievementDef[] = out.achievements;
export const BATCH5_DEEDS: DeedDef[] = out.deeds;
