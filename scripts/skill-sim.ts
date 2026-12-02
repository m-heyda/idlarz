// Skill sim: the numbers of Skills v2 measured (IDL-421), not guessed.
//   npm run skill-sim                          print the tables
//   npm run skill-sim -- --md                  also write docs/generated/skill-sim.md
//   npm run skill-sim -- --set=comet.base.power=2.5 --set=flame_hand.perLevel.power=0.05    try a number without editing the catalog (any number of SKILL_ROSTER; may be repeated)
// Three questions, answered with the real fight engine (`lib/fightSim.ts`) and the real catalogs:
//   1. XP pace: how many skill XP a fight gives, and so how many days a skill takes to level (the target: skills at level 2 to 3 when the hero is level 40).
//   2. Boss fragments: how many days the unlock (a tier 2 core), the first breakthrough (tier 3) and the second (tier 4) take, by the tier of the bosses that are fought.
//   3. The damage check: how much faster a fight is with a skill at level 10 with both breakthroughs than with Heal and Stun only (the target: no more than `MAX_EXTRA_DAMAGE_PCT`).
// The play model is the pacing sim's `human` profile (scripts/pace/profiles.ts, @category Pacing): a normal monster fight every 900 s and a boss fight every 3 h, with the days the hero reaches each level read from docs/generated/pace-baseline.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SKILL_BREAKTHROUGHS } from '../src/catalog/skillBreakthrough';
import { SKILL_DAMAGE_LIMITS } from '../src/catalog/skillEffects';
import { SKILL_CORE_COST, SKILL_CRAFT_RATIO, SKILL_FRAGMENT, SKILL_SCHOOLS } from '../src/catalog/skillMaterials';
import { ROSTER_IDS, SKILL_LEVEL_XP, SKILL_ROSTER, SKILL_XP, skillAtLevel, type RosterSkillId } from '../src/catalog/skillRoster';
import { COMBAT } from '../src/config/combatConfig';
import { PLAYER_CLASS_ORDER, type PlayerClassId } from '../src/config/playerClasses';
import { fullSet, simulateFight, simulateMany, spentCharacter, type SimResult } from '../src/lib/fightSim';
import { emptySkillbook, type Skillbook } from '../src/lib/offline/skillbook';
import { totalStatPoints } from '../src/utils/game/character';
import type { Equipment, MonsterType } from '../src/types/game';

// --set=skill.path=value: a number of the roster changed for this run only (the objects of the catalog are plain, so the engine reads the new value)
for (const arg of process.argv.filter((a) => a.startsWith('--set='))) {
	const [path, value] = arg.slice(6).split('=');
	const [id, ...keys] = path.split('.');
	// `combat.auto.wardBelowHpPct` reaches the combat config, anything else a skill of the roster
	const roots: Record<string, Record<string, unknown>> = { combat: COMBAT as unknown as Record<string, unknown> };
	let node: Record<string, unknown> = roots[id] ? roots[id] : (SKILL_ROSTER as unknown as Record<string, Record<string, unknown>>)[id];
	if (!node) throw new Error(`unknown skill ${id}`);
	for (const key of keys.slice(0, -1)) node = node[key] as Record<string, unknown>;
	node[keys[keys.length - 1]] = Number(value);
	console.log(`set ${path} = ${value}`);
}

/** The most extra damage the all-in loadout (three damage skills at level 10 with both breakthroughs) may add to a boss fight, as the time of the baseline over the time with the skills, minus one (IDL-421 asked for 45 %) */
const MAX_EXTRA_DAMAGE_PCT = SKILL_DAMAGE_LIMITS.allInPct;
/** The most one skill alone should add (three of them make the all-in loadout) */
const MAX_ONE_SKILL_PCT = SKILL_DAMAGE_LIMITS.oneSkillPct;

/** Fights per day of the pacing sim's `human` profile: a normal monster every 900 s, a boss every 3 h */
const NORMAL_FIGHTS_PER_DAY = 86400 / 900;
const BOSS_FIGHTS_PER_DAY = 86400 / (3 * 3600);

const CLASS_SKILL: Record<PlayerClassId, RosterSkillId> = { warrior: 'whirlwind', paladin: 'jade_spire', ranger: 'chain_orbs', mage: 'void_meteor' };
/** The shared skills in the order they unlock (hero levels 25 to 45) */
const SHARED: RosterSkillId[] = ROSTER_IDS.filter((id) => SKILL_ROSTER[id].kind === 'shared' && !['heal', 'stun'].includes(id)).sort(
	(a, b) => SKILL_ROSTER[a].unlockLevel - SKILL_ROSTER[b].unlockLevel,
);
const sharedAt = (level: number): RosterSkillId[] => SHARED.filter((id) => level >= SKILL_ROSTER[id].unlockLevel);

interface Stage {
	label: string;
	heroLevel: number;
	equipment: Equipment;
}
// the third slot opens at hero level 30, so these are the stages where a skill besides Heal and Stun can be worn
const STAGES: Stage[] = [
	{ label: 'hero 30 (obsidian + maul)', heroLevel: 30, equipment: fullSet('obsidian', 'obsidian_maul') },
	{ label: 'hero 42 (obsidian + titan maul)', heroLevel: 42, equipment: fullSet('obsidian', 'titan_maul') },
	{ label: 'hero 70 (obsidian + titan maul)', heroLevel: 70, equipment: fullSet('obsidian', 'titan_maul') },
];

/** Days at which the `human` pacing profile reaches hero level N (the baseline, interpolated between the levels it records) */
const baseline = JSON.parse(readFileSync(resolve(__dirname, '..', 'docs', 'generated', 'pace-baseline.json'), 'utf8')) as {
	profiles: Record<string, Record<string, number>>;
};
const levelDays: [number, number][] = [[1, 0]];
for (const [key, day] of Object.entries(baseline.profiles.human)) {
	const m = /^level(\d+)$/.exec(key);
	if (m) levelDays.push([Number(m[1]), day]);
}
levelDays.sort((a, b) => a[0] - b[0]);
const dayOfLevel = (level: number): number => {
	for (let i = 1; i < levelDays.length; i++) {
		const [l1, d1] = levelDays[i];
		const [l0, d0] = levelDays[i - 1];
		if (level <= l1) return d0 + ((d1 - d0) * (level - l0)) / (l1 - l0);
	}
	return levelDays[levelDays.length - 1][1];
};
const levelAtDay = (day: number): number => {
	for (let i = 1; i < levelDays.length; i++) {
		const [l1, d1] = levelDays[i];
		const [l0, d0] = levelDays[i - 1];
		if (day <= d1) return l0 + ((l1 - l0) * (day - d0)) / (d1 - d0);
	}
	return levelDays[levelDays.length - 1][0];
};

/** The share of the attribute points spent on Intelligence by the hero of the sim: Intelligence is the mana pool (20 + 4 per point) and its regeneration (0.5 + 0.05 per point), so a hero who wants to cast spends some of it */
const INT_SHARE = 0.15;
const characterFor = (heroLevel: number, intShare = INT_SHARE) => {
	const points = totalStatPoints(heroLevel);
	const intelligence = Math.round(points * intShare);
	const strength = Math.round((points - intelligence) * 0.55);
	return spentCharacter({ strength, intelligence, vitality: points - intelligence - strength });
};

/** How long a normal monster fight lasts at most in the sim: the pacing sim has the hero fight one every 900 s, and a fight that long would be a different game */
const NORMAL_FIGHT_SEC = 45;
const NORMAL: MonsterType = 'thistleBoar';
const BOSS: MonsterType = 'bossGreatAuroch';

/** The highest level of a monster the hero (with Heal and Stun, as every hero has them) still beats `minWin` of the time, and in at most `maxSec` seconds when given (a bisection: a stronger monster is never easier) */
const levelFor = (type: MonsterType, stage: Stage, cls: PlayerClassId, minWin: number, maxSec = Infinity): number => {
	let lo = 1;
	let hi = 160;
	while (lo < hi) {
		const mid = Math.ceil((lo + hi) / 2);
		const s = simulateMany(
			{ equipment: stage.equipment, character: characterFor(stage.heroLevel), level: stage.heroLevel, playerClass: cls, monster: { type, level: mid } },
			6,
			`lvl-${type}`,
		);
		if (s.winRate >= minWin && s.meanTimeSec <= maxSec) lo = mid;
		else hi = mid - 1;
	}
	return lo;
};

const book = (patch: Partial<Skillbook>): Skillbook => ({ ...emptySkillbook(), ...patch });

interface Measured {
	timeSec: number;
	winRate: number;
	skillXp: Record<string, number>;
}
const measure = (
	stage: Stage,
	monster: { type: MonsterType; level: number },
	playerClass: PlayerClassId,
	skillbook: Skillbook | undefined,
	runs: number,
): Measured => {
	let wins = 0;
	let time = 0;
	const skillXp: Record<string, number> = {};
	for (let i = 0; i < runs; i++) {
		const r: SimResult = simulateFight({
			equipment: stage.equipment,
			character: characterFor(stage.heroLevel),
			level: stage.heroLevel,
			monster,
			playerClass,
			skillbook,
			seed: `skill-sim-${playerClass}-${monster.type}-${i}`,
		});
		if (r.won) {
			wins++;
			time += r.timeSec;
		}
		for (const [id, xp] of Object.entries(r.skillXp)) skillXp[id] = (skillXp[id] ?? 0) + xp / runs;
	}
	return { timeSec: wins ? time / wins : NaN, winRate: wins / runs, skillXp };
};

// the loot engine logs when a pool is empty at a level it was not built for; the sim does not look at drops
for (const method of ['log', 'warn'] as const) {
	const original = console[method].bind(console);
	console[method] = (...args: unknown[]) => {
		if (typeof args[0] === 'string' && args[0].startsWith('[loot]')) return;
		original(...args);
	};
}

const fmt = (n: number, digits = 1): string =>
	Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits }) : '-';
const lines: string[] = [];
const out = (line = ''): void => {
	lines.push(line);
	console.log(line);
};

// ---- the fights each class has at each stage -----------------------------------------------------------------------------------------------------
interface Case {
	stage: Stage;
	cls: PlayerClassId;
	normalLevel: number;
	bossLevel: number;
	baseNormal: Measured;
	baseBoss: Measured;
}
const cases: Case[] = [];
for (const stage of STAGES) {
	for (const cls of PLAYER_CLASS_ORDER) {
		const normalLevel = levelFor(NORMAL, stage, cls, 0.9, NORMAL_FIGHT_SEC);
		const bossLevel = levelFor(BOSS, stage, cls, 0.5);
		cases.push({
			stage,
			cls,
			normalLevel,
			bossLevel,
			baseNormal: measure(stage, { type: NORMAL, level: normalLevel }, cls, undefined, 12),
			baseBoss: measure(stage, { type: BOSS, level: bossLevel }, cls, undefined, 12),
		});
	}
}

out('# Skill sim');
out();
out('Generated by `npm run skill-sim` (part of `npm run docs:gen`). Do not edit by hand.');
out();
out(
	`The numbers of Skills v2 measured with the real fight engine (IDL-421). Play model: the pacing sim's \`human\` profile, a normal monster fight every 900 s (${NORMAL_FIGHTS_PER_DAY} a day) and a boss fight every 3 h (${BOSS_FIGHTS_PER_DAY} a day), with the days the hero reaches each level read from \`pace-baseline.json\`. The hero spends ${Math.round(INT_SHARE * 100)} % of the points on Intelligence (the mana pool) and the rest 55 % Strength, 45 % Vitality, and wears Heal and Stun in the first two slots (without Heal a fight at its own level is lost); the third slot, open from hero level 30, holds the skill measured. A fight is a normal monster at the highest level the hero beats 90 % of the time within ${NORMAL_FIGHT_SEC} s, or a boss it beats half of the time, with Heal and Stun alone, 12 sealed runs each. Skill XP per cast is ${SKILL_XP.perCooldownSec} per second of cooldown, Auto on.`,
);
out();
out(
	`Mana: the pool is ${STAGES.map((st) => `${20 + 4 * characterFor(st.heroLevel).intelligence} at hero ${st.heroLevel}`).join(', ')}, regenerating ${STAGES.map((st) => fmt(0.5 + 0.05 * characterFor(st.heroLevel).intelligence, 2)).join(', ')} a second; a hero with no Intelligence has 40 and 0.75 a second, and a skill that costs more than the pool is never cast. Mana costs at level 1: ${ROSTER_IDS.map((id) => `${SKILL_ROSTER[id].name} ${SKILL_ROSTER[id].base.manaCost}`).join(', ')}.`,
);
out();
out('| Stage | Class | Normal monster (lvl) | Heal and Stun: win, s | Boss (lvl) | Heal and Stun: win, s |');
out('|---|---|---|---|---|---|');
for (const c of cases) {
	out(
		`| ${c.stage.label} | ${c.cls} | ${c.normalLevel} | ${fmt(c.baseNormal.winRate * 100, 0)} %, ${fmt(c.baseNormal.timeSec)} s | ${c.bossLevel} | ${fmt(c.baseBoss.winRate * 100, 0)} %, ${fmt(c.baseBoss.timeSec)} s |`,
	);
}
out();

// ---- 1. XP and days -----------------------------------------------------------------------------------------------------------------------------------
interface XpRow {
	c: Case;
	skill: RosterSkillId;
	normal: Measured;
	boss: Measured;
	xpPerDay: number;
}
const xpRows: XpRow[] = [];
for (const c of cases) {
	for (const skill of [CLASS_SKILL[c.cls], ...sharedAt(c.stage.heroLevel)]) {
		const sb = book({ unlocked: SHARED, loadout: ['heal', 'stun', skill] });
		const normal = measure(c.stage, { type: NORMAL, level: c.normalLevel }, c.cls, sb, 8);
		const boss = measure(c.stage, { type: BOSS, level: c.bossLevel }, c.cls, sb, 8);
		xpRows.push({
			c,
			skill,
			normal,
			boss,
			xpPerDay: NORMAL_FIGHTS_PER_DAY * normal.winRate * (normal.skillXp[skill] ?? 0) + BOSS_FIGHTS_PER_DAY * boss.winRate * (boss.skillXp[skill] ?? 0),
		});
	}
}
out('## 1. Skill XP and the days a skill takes to level');
out();
out(
	`The XP a skill needs: level 2 ${SKILL_LEVEL_XP[1].toLocaleString('en-US')}, level 3 ${SKILL_LEVEL_XP[2].toLocaleString('en-US')}, level 4 ${SKILL_LEVEL_XP[3].toLocaleString('en-US')}, the first wall (a full bar at level 4) ${(SKILL_LEVEL_XP[4] - 1).toLocaleString('en-US')}, the second wall ${(SKILL_LEVEL_XP[8] - 1).toLocaleString('en-US')}, level 10 ${SKILL_LEVEL_XP[9].toLocaleString('en-US')}. XP per day is the XP a fight gave times the fights of the \`human\` profile that the hero won.`,
);
out();
out('| Stage | Class | Skill in slot 3 | XP per normal fight | XP per boss fight | XP per day | Days to level 2 | to level 3 | to the first wall |');
out('|---|---|---|---|---|---|---|---|---|');
for (const r of xpRows) {
	out(
		`| ${r.c.stage.label} | ${r.c.cls} | ${SKILL_ROSTER[r.skill].name} | ${fmt(r.normal.skillXp[r.skill] ?? 0, 0)} | ${fmt(r.boss.skillXp[r.skill] ?? 0, 0)} | ${fmt(r.xpPerDay, 0)} | ${fmt(SKILL_LEVEL_XP[1] / r.xpPerDay)} | ${fmt(SKILL_LEVEL_XP[2] / r.xpPerDay)} | ${fmt((SKILL_LEVEL_XP[4] - 1) / r.xpPerDay)} |`,
	);
}
out();

/** The XP a skill has when the hero reaches a level: it earns from the day the hero is level 30 (slot 3) and the skill is unlocked, at the rate of the stage the hero has reached by then (the sim gives the hero the core the day the level allows) */
const xpWhenHeroIs = (cls: PlayerClassId, skill: RosterSkillId, heroLevel: number): number => {
	const start = Math.max(dayOfLevel(30), dayOfLevel(SKILL_ROSTER[skill].unlockLevel));
	let xp = 0;
	for (let day = start; day < dayOfLevel(heroLevel); day += 0.1) {
		const rate =
			[...xpRows].reverse().find((r) => r.c.cls === cls && r.skill === skill && r.c.stage.heroLevel <= levelAtDay(day)) ??
			xpRows.find((r) => r.c.cls === cls && r.skill === skill);
		if (rate) xp += rate.xpPerDay * 0.1;
	}
	return xp;
};
const levelOfXp = (xp: number): number => SKILL_LEVEL_XP.filter((need) => xp >= need).length;
out('### Skill levels when the hero is level 40 and 50');
out();
out(
	`The class skill, worn in the third slot from hero level 30 (day ${fmt(dayOfLevel(30))}); the hero reaches level 40 on day ${fmt(dayOfLevel(40))} and level 50 on day ${fmt(dayOfLevel(50))}. Target: skills at level 2 to 3 at hero level 40.`,
);
out();
out('| Class | Skill | XP at hero 40 | skill level | XP at hero 50 | skill level |');
out('|---|---|---|---|---|---|');
for (const cls of PLAYER_CLASS_ORDER) {
	const skill = CLASS_SKILL[cls];
	const x40 = xpWhenHeroIs(cls, skill, 40);
	const x50 = xpWhenHeroIs(cls, skill, 50);
	out(`| ${cls} | ${SKILL_ROSTER[skill].name} | ${fmt(x40, 0)} | ${levelOfXp(x40)} | ${fmt(x50, 0)} | ${levelOfXp(x50)} |`);
}
out();

// ---- 2. fragments, cores, days -----------------------------------------------------------------------------------------------------------------------
const killsPerFragment = (1 - Math.pow(1 - SKILL_FRAGMENT.chance, SKILL_FRAGMENT.pityAfter)) / SKILL_FRAGMENT.chance;
const fragmentsPerBossKill = 1 / killsPerFragment;
out('## 2. Fragments and cores');
out();
out(
	`A boss kill drops a fragment with chance ${SKILL_FRAGMENT.chance}, guaranteed after ${SKILL_FRAGMENT.pityAfter - 1} kills without one: ${fmt(fragmentsPerBossKill, 3)} fragments per boss kill (${fmt(killsPerFragment, 2)} kills per fragment). The school is one of ${SKILL_SCHOOLS.length} at random, and ${SKILL_CRAFT_RATIO} pieces of a tier craft 1 of the next. The piece a boss drops has the tier of its biome (\`SKILL_FRAGMENT.tierOfBiome\`: tier 1 for the plains to the swamp, tier 2 for the lake, the tundra and the jungle, and so on). The \`human\` profile fights ${BOSS_FIGHTS_PER_DAY} bosses a day; the table shows the days to one core of a given school by the tier of the bosses fought and the bosses won a day.`,
);
out();
out(
	'| Boss tier fought | Boss kills per day | Pieces of that tier per day | Days to the unlock (1 tier 2 core of a school) | Days to breakthrough 1 (tier 3) | Days to breakthrough 2 (tier 4) |',
);
out('|---|---|---|---|---|---|');
const daysFor = (bossTier: number, coreTier: number, killsPerDay: number): number => {
	const perSchool = (killsPerDay * fragmentsPerBossKill) / SKILL_SCHOOLS.length;
	return coreTier < bossTier ? 0 : Math.pow(SKILL_CRAFT_RATIO, coreTier - bossTier) / perSchool;
};
for (const [bossTier, killsPerDay] of [
	[1, BOSS_FIGHTS_PER_DAY],
	[1, BOSS_FIGHTS_PER_DAY / 2],
	[2, BOSS_FIGHTS_PER_DAY],
	[2, BOSS_FIGHTS_PER_DAY / 2],
	[3, BOSS_FIGHTS_PER_DAY / 2],
] as const) {
	out(
		`| tier ${bossTier} | ${fmt(killsPerDay)} | ${fmt(killsPerDay * fragmentsPerBossKill, 2)} | ${fmt(daysFor(bossTier, SKILL_CORE_COST.unlock, killsPerDay))} | ${fmt(daysFor(bossTier, SKILL_CORE_COST.breakthrough1, killsPerDay))} | ${fmt(daysFor(bossTier, SKILL_CORE_COST.breakthrough2, killsPerDay))} |`,
	);
}
out();
out('Targets (IDL-421): the unlock about 2 days of normal play, a breakthrough about a week.');
out();

// ---- 3. the damage check ----------------------------------------------------------------------------------------------------------------------------
out('## 3. The damage check');
out();
out(
	`Every skill at level 10 with both breakthroughs, against the same hero with Heal and Stun only. "Extra damage" is how much faster the monster dies: the time of the baseline over the time with the skill, minus one. Two checks, on a boss and on a normal monster: **one skill in the third slot** (Heal, Stun and that skill; the limit is ${MAX_ONE_SKILL_PCT} % on a boss) and **all in** (the class skill, Comet and Flame Hand, nothing else; the limit is ${MAX_EXTRA_DAMAGE_PCT} %). The mana pool of the stage is the one above.`,
);
out();
const MAX_XP = SKILL_LEVEL_XP[9];
/** The loadout, with the skills in `maxed` (default: all of them) at level 10 with both breakthroughs and the others at level 1 */
const maxedBook = (loadout: RosterSkillId[], maxed: RosterSkillId[] = loadout): Skillbook =>
	book({
		unlocked: SHARED,
		xp: Object.fromEntries(maxed.map((id) => [id, MAX_XP])),
		stage: Object.fromEntries(maxed.map((id) => [id, 2])),
		loadout: [...loadout, null, null].slice(0, 3) as (string | null)[],
	});
const extra = (b: number, sk: number): number => (b / sk - 1) * 100;
let worstOne = 0;
let worstAll = 0;
const oneRows: string[] = [];
for (const c of cases.filter((x) => x.stage.heroLevel >= 42)) {
	for (const id of [CLASS_SKILL[c.cls], ...SHARED]) {
		const sb = maxedBook(['heal', 'stun', id], [id]);
		const boss = measure(c.stage, { type: BOSS, level: c.bossLevel }, c.cls, sb, 12);
		const normal = measure(c.stage, { type: NORMAL, level: c.normalLevel }, c.cls, sb, 12);
		const bossExtra = extra(c.baseBoss.timeSec, boss.timeSec);
		worstOne = Math.max(worstOne, bossExtra);
		oneRows.push(
			`| ${c.stage.label} | ${c.cls} | ${SKILL_ROSTER[id].name} | ${fmt(bossExtra, 0)} % | ${fmt(extra(c.baseNormal.timeSec, normal.timeSec), 0)} % |`,
		);
	}
}
out('| Stage | Class | Skill in the third slot | Boss: extra damage | Normal: extra damage |');
out('|---|---|---|---|---|');
for (const row of oneRows) out(row);
out();
out('| Stage | Class | All in | Boss: extra damage | Normal: extra damage |');
out('|---|---|---|---|---|');
for (const c of cases.filter((x) => x.stage.heroLevel >= 42)) {
	const loadout: RosterSkillId[] = [CLASS_SKILL[c.cls], 'comet', 'flame_hand'];
	const sb = maxedBook(loadout);
	const boss = measure(c.stage, { type: BOSS, level: c.bossLevel }, c.cls, sb, 12);
	const normal = measure(c.stage, { type: NORMAL, level: c.normalLevel }, c.cls, sb, 12);
	const bossExtra = extra(c.baseBoss.timeSec, boss.timeSec);
	worstAll = Math.max(worstAll, bossExtra);
	out(
		`| ${c.stage.label} | ${c.cls} | ${loadout.map((id) => SKILL_ROSTER[id].name).join(', ')} | ${fmt(bossExtra, 0)} % | ${fmt(extra(c.baseNormal.timeSec, normal.timeSec), 0)} % |`,
	);
}
out();
out(
	`Worst boss case with one skill added: ${fmt(worstOne, 0)} % (limit ${MAX_ONE_SKILL_PCT} %): ${worstOne <= MAX_ONE_SKILL_PCT ? 'inside' : 'OUTSIDE'}. All in: ${fmt(worstAll, 0)} % (limit ${MAX_EXTRA_DAMAGE_PCT} %): ${worstAll <= MAX_EXTRA_DAMAGE_PCT ? 'inside' : 'OUTSIDE'}.`,
);
out();
out(
	`The breakthroughs are \`SKILL_BREAKTHROUGHS\` (${Object.values(SKILL_BREAKTHROUGHS).length} skills, 2 each); what Stun's exposure and Flame Hand's burn add to the damage a monster takes is cut at \`SKILL_EXPOSE_CAP_PCT\` (docs/BONUSES.md). Skill levels at 10: Comet hits ${fmt(skillAtLevel('comet', 10).power)} hits, Flame Hand burns ${fmt(skillAtLevel('flame_hand', 10).power * 100, 0)} % of a hit a second.`,
);

// ---- 4. Heal and Stun by level ----------------------------------------------------------------------------------------------------------------------
out();
out('## 4. Heal and Stun by level');
out();
out(
	`Heal and Stun are cast at their level like the other skills (IDL-425): at level 10 Heal restores ${fmt(skillAtLevel('heal', 10).power * 100, 0)} % of max HP (level 1: 25 %) and costs ${fmt(skillAtLevel('heal', 10).manaCost, 0)} mana every ${fmt(skillAtLevel('heal', 10).cooldownSec)} s, Stun freezes for ${fmt(skillAtLevel('stun', 10).power)} s (level 1: 10 s) every ${fmt(skillAtLevel('stun', 10).cooldownSec)} s. The fights below are the boss of the stage with Heal and Stun alone, at level 1, at level 10 and at level 10 with both breakthroughs (36 runs each); "HP left" is the share of max HP the hero has when the boss falls. The limit: a levelled Heal and Stun may not raise the boss win rate by more than ${SKILL_DAMAGE_LIMITS.healStunWinPct} points.`,
);
out();
out('| Stage | Class | Level 1: win, s, HP left | Level 10, no breakthrough | Level 10 + both breakthroughs | Win rate gained (levels, then all) |');
out('|---|---|---|---|---|---|');
let worstWin = 0;
const healStunBook = (stage: 0 | 2): Skillbook =>
	book({ xp: { heal: MAX_XP, stun: MAX_XP }, stage: stage ? { heal: 2, stun: 2 } : {}, loadout: ['heal', 'stun', null] });
for (const c of cases.filter((x) => x.stage.heroLevel >= 42)) {
	const at = (sb: Skillbook | undefined) =>
		simulateMany(
			{
				equipment: c.stage.equipment,
				character: characterFor(c.stage.heroLevel),
				level: c.stage.heroLevel,
				playerClass: c.cls,
				skillbook: sb,
				monster: { type: BOSS, level: c.bossLevel },
			},
			36,
			`heal-stun-${c.cls}`,
		);
	const low = at(undefined);
	const levels = at(healStunBook(0));
	const high = at(healStunBook(2));
	const cell = (m: ReturnType<typeof at>) => `${fmt(m.winRate * 100, 0)} %, ${fmt(m.meanTimeSec)} s, ${fmt(m.meanHpLeft * 100, 0)} %`;
	const gainedLevels = (levels.winRate - low.winRate) * 100;
	const gained = (high.winRate - low.winRate) * 100;
	worstWin = Math.max(worstWin, gained);
	out(`| ${c.stage.label} | ${c.cls} | ${cell(low)} | ${cell(levels)} | ${cell(high)} | ${fmt(gainedLevels, 0)}, ${fmt(gained, 0)} points |`);
}
out();
out(
	`Worst gain: ${fmt(worstWin, 0)} points (limit ${SKILL_DAMAGE_LIMITS.healStunWinPct}): ${worstWin <= SKILL_DAMAGE_LIMITS.healStunWinPct ? 'inside' : 'OUTSIDE'}.`,
);

if (process.argv.includes('--md')) {
	writeFileSync(resolve(__dirname, '..', 'docs', 'generated', 'skill-sim.md'), lines.join('\n') + '\n');
	console.log('wrote docs/generated/skill-sim.md');
}
