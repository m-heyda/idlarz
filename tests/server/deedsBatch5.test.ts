import test from 'node:test';
import assert from 'node:assert/strict';
import { ACHIEVEMENTS, deedById } from '../../src/catalog/achievements';
import { BATCH5_DEEDS } from '../../src/catalog/achievementsBatch5';
import { META } from '../../src/catalog/monsterMeta';
import { ROSTER_IDS, SKILL_LEVEL_XP } from '../../src/catalog/skillRoster';
import { conditionProgress, type DeedFacts } from '../../src/lib/deeds';
import { emptyStats } from '../../src/lib/offline/stats';

// 0.9.11 batch 5: skills, gear, bosses, land and pets. The numbers come from counters the ledger already keeps.

const facts = (patch: Partial<DeedFacts> = {}): DeedFacts => ({ stats: emptyStats(), castleLevel: 1, rebirths: 0, buildings: 0, ...patch });
const BOSSES = Object.keys(META).filter((id) => META[id].tags.includes('Boss'));

test('the deeds are new, climbing and their goals fit what the game holds', () => {
	assert.equal(BATCH5_DEEDS.length, 7);
	for (const deed of BATCH5_DEEDS) {
		const goals = deed.tiers.map((id) => {
			const when = ACHIEVEMENTS.find((a) => a.id === id)!.when;
			return conditionProgress(when, facts()).goal;
		});
		assert.deepEqual(
			[...goals].sort((a, b) => a - b),
			goals,
			`${deed.id} climbs`,
		);
		assert.ok(deedById(deed.id));
	}
	const goalOf = (id: string) => conditionProgress(ACHIEVEMENTS.find((a) => a.id === id)!.when, facts()).goal;
	assert.equal(goalOf('maxed_11'), ROSTER_IDS.length, 'every skill of the roster');
	// the Magma Tyrant (Lava Fields, 0.9.14) came after this deed shipped: it keeps its goal, every boss there was then
	assert.equal(goalOf('bosstypes_14'), BOSSES.length - 1, 'every boss of 0.9.11');
	assert.equal(goalOf('dressed_14'), 14, 'every equipment slot');
	assert.ok(goalOf('menagerie_4') <= 5, 'four deed pets plus the gift');
});

test('skills at a level count the skills that reached it', () => {
	const stats = emptyStats();
	const xp: Record<string, number> = {};
	ROSTER_IDS.slice(0, 3).forEach((id) => (xp[id] = SKILL_LEVEL_XP[9]));
	ROSTER_IDS.slice(3, 5).forEach((id) => (xp[id] = SKILL_LEVEL_XP[4]));
	const f = facts({ stats: { ...stats, skillbook: { ...stats.skillbook, xp } } });
	const at = (level: number) => conditionProgress({ kind: 'skillsAtLevel', level, min: 1 }, f).cur;
	assert.equal(at(10), 3);
	assert.equal(at(5), 5);
	assert.equal(at(1), ROSTER_IDS.length);
});

test('boss types count each boss once, whatever its kills; ordinary monsters do not count', () => {
	const stats = emptyStats();
	const kills: Record<string, number> = { [BOSSES[0]]: 40, [BOSSES[1]]: 1, [BOSSES[2]]: 0, mossbackWolf: 900 };
	assert.equal(conditionProgress({ kind: 'bossTypes', min: 1 }, facts({ stats: { ...stats, kills } })).cur, 2);
});

test('pets and worn gear read the facts', () => {
	assert.equal(conditionProgress({ kind: 'pets', min: 1 }, facts({ pets: 3 })).cur, 3);
	assert.equal(conditionProgress({ kind: 'pets', min: 1 }, facts()).cur, 0);
	assert.equal(conditionProgress({ kind: 'wornRarity', rarity: 'uncommon', min: 14 }, facts({ kit: { uncommon: 9, epic: 4, legendary: 1 } })).cur, 9);
	assert.equal(conditionProgress({ kind: 'wornLevel', min: 80 }, facts({ wornLevel: 83 })).cur, 83);
});
