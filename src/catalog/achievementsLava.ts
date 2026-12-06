import type { AchievementDef, DeedDef } from './achievements';
import { createDeedBuilder } from './deedBuilder';

// The Lava Fields' deeds (IDL-371, 0.9.14): the first lava tile and the Magma Tyrant. Appended after every earlier achievement (never reordered). Both read numbers the server already holds (the biomes of the
// stored map, the kill counts of the ledger), like the other explorer and boss deeds.

const { out, deed } = createDeedBuilder();

deed(
	'explorer_lava',
	'New land: Lava Fields',
	'Unlock your first Lava Fields tile.',
	'explorer',
	['biome', 'rebirth'],
	'map_flag_bronze',
	'Past the last battle the ground cracks open, and the realm keeps growing anyway.',
	'Lava Fields tiles appear after the sixth rebirth, at least 26 tiles from the castle. Buy one from the map.',
	[{ suffix: '', id: 'biome_lava', when: { kind: 'biome', biome: 'lava' }, text: 'Unlock your first Lava Fields tile.', points: 10 }],
);
deed(
	'tyrant_slayer',
	'Tyrant Slayer',
	'Defeat The Magma Tyrant in the Lava Fields.',
	'combat',
	['boss', 'rebirth'],
	'skull_bronze',
	'The first fire of the world went back to sleep. For now.',
	'The Magma Tyrant stands in the Lava Fields (rebirth 6), 8 or more tiles from the castle.',
	[
		{ suffix: 'I', id: 'bane_tyrant', when: { kind: 'kill', monster: 'bossMagmaTyrant', min: 1 }, text: 'Defeat The Magma Tyrant.', points: 30 },
		{
			suffix: 'II',
			id: 'bane_tyrant_10',
			when: { kind: 'kill', monster: 'bossMagmaTyrant', min: 10 },
			text: 'Defeat The Magma Tyrant 10 times.',
			points: 90,
			title: { id: 'tyrantbane', name: 'Tyrantbane' },
		},
	],
);

export const LAVA_ACHIEVEMENTS: readonly AchievementDef[] = out.achievements;
export const LAVA_DEEDS: readonly DeedDef[] = out.deeds;
