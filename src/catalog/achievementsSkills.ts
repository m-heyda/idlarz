import type { AchievementDef, DeedDef } from './achievements';
import { createDeedBuilder, ROMAN } from './deedBuilder';

// The deeds of Skills v2 (IDL-424): learning skills, levelling them, breaking through, crafting cores and collecting the fragments. Every id is new and appended after the earlier batches (never reordered); gems follow the tier position (`tierGems`), the
// points are a score in the Hall of Deeds (a little at the start, more at the top). The counters are in the ledger's lifetime stats: the skillbook (`stats.skillbook`) and two counts of the crafting bag (`skillFragments`, `skillCores`).

const { out, deed } = createDeedBuilder();

type Tier = { goal: number; id: string; points: number };
const tiers = (kind: 'skillsLearned' | 'skillLevels' | 'breakthroughs' | 'skillCores' | 'skillFragments', text: (goal: number) => string, list: Tier[]) =>
	list.map((t, i) => ({ suffix: ROMAN[i], id: t.id, when: { kind, min: t.goal } as AchievementDef['when'], text: text(t.goal), points: t.points }));

deed(
	'skills_learned',
	'Apprentice of the Arts',
	'Learn skills: unlock them with a core or use them in a fight.',
	'hero',
	['skills'],
	'star_silver',
	'Every art begins with a first clumsy cast.',
	'A skill counts once it has XP or you unlocked it with a core. Heal and Stun count too; the class skills count once you have used them, even after a change of class.',
	tiers('skillsLearned', (n) => (n === 1 ? 'Learn a skill.' : `Learn ${n} skills.`), [
		{ goal: 1, id: 'arts_1', points: 5 },
		{ goal: 3, id: 'arts_3', points: 15 },
		{ goal: 6, id: 'arts_6', points: 40 },
		{ goal: 11, id: 'arts_11', points: 80 },
	]),
);
deed(
	'skills_practised',
	'Practised',
	'Raise your skills: every level of every skill counts.',
	'hero',
	['skills'],
	'star_silver',
	'Practice does not make perfect, it makes the cooldown shorter.',
	'Skills level up as they do something in a fight. A skill at level 4 counts 3 here, so all eleven at level 10 make 99.',
	tiers('skillLevels', (n) => `Gain ${n} skill levels, all skills together.`, [
		{ goal: 5, id: 'practised_5', points: 10 },
		{ goal: 10, id: 'practised_10', points: 25 },
		{ goal: 25, id: 'practised_25', points: 60 },
		{ goal: 50, id: 'practised_50', points: 120 },
	]),
);
deed(
	'skills_breakthrough',
	'Breakthrough',
	'Break your skills through their walls at level 4 and 8.',
	'hero',
	['skills'],
	'star_silver',
	'Where the bar stops, a core begins.',
	'Spend a Greater Core (level 4) or a Perfect Core (level 8) on the Skills tab when a skill waits at its wall. Every skill has two, 22 in all.',
	tiers('breakthroughs', (n) => (n === 1 ? 'Break a skill through.' : `Do ${n} breakthroughs.`), [
		{ goal: 1, id: 'broke_1', points: 15 },
		{ goal: 5, id: 'broke_5', points: 40 },
		{ goal: 11, id: 'broke_11', points: 90 },
		{ goal: 22, id: 'broke_22', points: 200 },
	]),
);
deed(
	'skills_core_smith',
	'Core Smith',
	'Craft skill cores out of boss fragments.',
	'craft',
	['skills', 'crafting'],
	'hammer_bronze',
	'Two small pieces, one that means it.',
	'Crafting turns 2 pieces of a school into one of the next tier (fragment, Core, Greater Core, Perfect Core). Every core you collect from a craft counts.',
	tiers('skillCores', (n) => (n === 1 ? 'Craft a skill core.' : `Craft ${n} skill cores.`), [
		{ goal: 1, id: 'coresmith_1', points: 10 },
		{ goal: 5, id: 'coresmith_5', points: 25 },
		{ goal: 15, id: 'coresmith_15', points: 60 },
		{ goal: 40, id: 'coresmith_40', points: 120 },
	]),
);
deed(
	'skills_fragment_hunter',
	'Fragment Hunter',
	'Collect the skill fragments bosses leave behind.',
	'combat',
	['skills', 'bosses'],
	'skull_bronze',
	'Every boss keeps something it does not know it has.',
	'Bosses drop a fragment of a random school now and then, and after ten kills without one the next always does. Pieces that did not fit in the crafting bag do not count.',
	tiers('skillFragments', (n) => (n === 1 ? 'Collect a skill fragment.' : `Collect ${n} skill fragments.`), [
		{ goal: 1, id: 'fragments_1', points: 5 },
		{ goal: 10, id: 'fragments_10', points: 20 },
		{ goal: 50, id: 'fragments_50', points: 50 },
		{ goal: 150, id: 'fragments_150', points: 100 },
	]),
);

export const SKILL_ACHIEVEMENTS: readonly AchievementDef[] = out.achievements;
export const SKILL_DEEDS: readonly DeedDef[] = out.deeds;
