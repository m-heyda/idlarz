import test from 'node:test';
import assert from 'node:assert/strict';
import { ACHIEVEMENTS, DEEDS, deedById } from '../../src/catalog/achievements';
import { SKILL_ACHIEVEMENTS, SKILL_DEEDS } from '../../src/catalog/achievementsSkills';
import { DEED_MILESTONES } from '../../src/catalog/deedMilestones';
import { tierGems } from '../../src/catalog/deedRewards';
import { SKILL_BREAKTHROUGH_LEVELS, SKILL_LEVEL_XP, ROSTER_IDS } from '../../src/catalog/skillRoster';
import { skillPieceTier } from '../../src/catalog/skillMaterials';
import { STARTER_EQUIPMENT } from '../../src/config/itemCatalog';
import { conditionProgress, TOTAL_DEED_POINTS, type DeedFacts } from '../../src/lib/deeds';
import { fullSet, simulateFight, spentCharacter } from '../../src/lib/fightSim';
import { emptySkillbook } from '../../src/lib/offline/skillbook';
import { emptyStats, isEmptyStats, readStats, recordSkillCores, recordSkillFragments, statsToJson } from '../../src/lib/offline/stats';

// IDL-424: the deeds of Skills v2 and the counters they read.

const facts = (over: Partial<DeedFacts['stats']> = {}): DeedFacts => ({ stats: { ...emptyStats(), ...over }, castleLevel: 1, rebirths: 0, buildings: 0 });
const book = (patch: Partial<ReturnType<typeof emptySkillbook>>) => ({ skillbook: { ...emptySkillbook(), ...patch } });

test('five deeds of four tiers, appended after the earlier batches, gems by the tier position and points that climb', () => {
	assert.equal(SKILL_DEEDS.length, 5);
	assert.equal(SKILL_ACHIEVEMENTS.length, 20);
	const ids = ACHIEVEMENTS.map((a) => a.id);
	assert.deepEqual(
		ids.slice(ids.indexOf(SKILL_ACHIEVEMENTS[0].id), ids.indexOf(SKILL_ACHIEVEMENTS[0].id) + 20),
		SKILL_ACHIEVEMENTS.map((a) => a.id),
		'the tiers sit together, after the paragon deed',
	);
	for (const deed of SKILL_DEEDS) {
		assert.equal(deedById(deed.id)?.tiers.length, 4);
		const tiers = deed.tiers.map((id) => SKILL_ACHIEVEMENTS.find((a) => a.id === id)!);
		assert.deepEqual(
			tiers.map((t) => t.rewards.gems),
			[0, 1, 2, 3].map(tierGems),
		);
		const points = tiers.map((t) => t.rewards.points ?? 0);
		assert.ok(
			points.every((p, i) => p > 0 && (i === 0 || p > points[i - 1])),
			`${deed.id} points climb`,
		);
	}
	assert.equal(new Set(ACHIEVEMENTS.map((a) => a.id)).size, ACHIEVEMENTS.length);
	assert.equal(new Set(DEEDS.map((d) => d.id)).size, DEEDS.length);
});

test('the last milestone still sits at about 85 % of all the deed points with the skill deeds in', () => {
	const last = DEED_MILESTONES[DEED_MILESTONES.length - 1];
	assert.equal(last.id, 'dm_16500');
	assert.ok(last.points / TOTAL_DEED_POINTS > 0.8 && last.points / TOTAL_DEED_POINTS <= 0.9);
	assert.equal(last.bonus, undefined, 'gems only: the bonus is at its cap');
});

test('skills learned counts the skills with XP or a core, once each', () => {
	const when = { kind: 'skillsLearned', min: 3 } as const;
	assert.deepEqual(conditionProgress(when, facts()), { cur: 0, goal: 3 });
	assert.equal(conditionProgress(when, facts(book({ xp: { heal: 10, stun: 5 } }))).cur, 2);
	assert.equal(
		conditionProgress(when, facts(book({ xp: { heal: 10 }, unlocked: ['heal', 'comet', 'poison'] }))).cur,
		3,
		'a skill with XP and an unlock is one skill',
	);
	assert.equal(conditionProgress(when, facts(book({ xp: Object.fromEntries(ROSTER_IDS.map((id) => [id, 1])) }))).cur, ROSTER_IDS.length);
});

test('skill levels gained add up over every skill, and breakthroughs over every stage', () => {
	const levels = { kind: 'skillLevels', min: 5 } as const;
	assert.equal(
		conditionProgress(levels, facts(book({ xp: { heal: SKILL_LEVEL_XP[3], stun: SKILL_LEVEL_XP[1] } }))).cur,
		3 + 1,
		'level 4 counts 3 and level 2 counts 1',
	);
	assert.equal(conditionProgress(levels, facts()).cur, 0, 'everything at level 1 counts nothing');
	const breaks = { kind: 'breakthroughs', min: 5 } as const;
	assert.equal(conditionProgress(breaks, facts(book({ stage: { heal: 2, comet: 1, whirlwind: 1 } }))).cur, 4);
	assert.equal(SKILL_BREAKTHROUGH_LEVELS.length * ROSTER_IDS.length, 22, 'the top tier is every breakthrough of every skill');
});

test('skill pieces are told from other bag keys, fragments from cores', () => {
	assert.deepEqual(['ing_skill_fire_1', 'ing_skill_body_4', 'ing_skill_arcane_2'].map(skillPieceTier), [1, 4, 2]);
	assert.deepEqual(['ing_skill_fire_5', 'ing_skill_wind_1', 'junk_skill_fire_1', 'ing_ichor', 'skill_fire_1'].map(skillPieceTier), [
		null,
		null,
		null,
		null,
		null,
	]);
	const dropped = recordSkillFragments(emptyStats(), { ing_skill_fire_1: 1, ing_skill_body_2: 2, ing_ichor: 5, junk_x: 3 });
	assert.equal(dropped.skillFragments, 3, 'pieces of any tier, nothing else');
	assert.equal(recordSkillFragments(emptyStats(), {}).skillFragments, 0);
	const crafted = recordSkillCores(
		emptyStats(),
		{ ing_skill_fire_1: 6, ing_skill_fire_2: 1 },
		{ ing_skill_fire_1: 0, ing_skill_fire_2: 3, ing_skill_body_3: 1 },
	);
	assert.equal(crafted.skillCores, 3, 'two more tier 2 and one tier 3; the fragments spent do not count');
	assert.equal(recordSkillCores(emptyStats(), { ing_skill_fire_2: 3 }, { ing_skill_fire_2: 1 }).skillCores, 0, 'a core spent is not a core crafted');
});

test('the two counters are left out while empty, read tolerantly and survive the stored form', () => {
	assert.equal(isEmptyStats(emptyStats()), true);
	assert.equal('skillFragments' in statsToJson(emptyStats()), false);
	const counted = { ...emptyStats(), skillFragments: 12, skillCores: 4 };
	assert.equal(isEmptyStats(counted), false);
	const back = readStats(JSON.parse(JSON.stringify(statsToJson(counted))));
	assert.deepEqual([back.skillFragments, back.skillCores], [12, 4]);
	const damaged = readStats({ skillFragments: 'lots', skillCores: -3 });
	assert.deepEqual([damaged.skillFragments, damaged.skillCores], [0, 0]);
	assert.deepEqual(conditionProgress({ kind: 'skillFragments', min: 50 }, facts(counted)), { cur: 12, goal: 50 });
	assert.deepEqual(conditionProgress({ kind: 'skillCores', min: 5 }, facts(counted)), { cur: 4, goal: 5 });
});

test('a boss kill the server pays counts the fragment it dropped; a normal monster counts none', () => {
	let fragments = 0;
	for (let i = 0; i < 24; i++) {
		const r = simulateFight({
			equipment: fullSet('obsidian', 'titan_maul'),
			character: spentCharacter({ strength: 80, vitality: 60 }),
			level: 60,
			monster: { type: 'bossGreatAuroch', level: 5 },
			seed: `fragment-${i}`,
		});
		assert.ok(r.won);
		assert.ok(r.stats.skillFragments <= 1);
		fragments += r.stats.skillFragments;
	}
	assert.ok(fragments > 0 && fragments < 24, `${fragments} of 24 boss kills`);
	const normal = simulateFight({ equipment: STARTER_EQUIPMENT, level: 20, monster: { type: 'thistleBoar', level: 1 }, seed: 'normal' });
	assert.equal(normal.stats.skillFragments, 0);
});
