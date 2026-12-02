import test from 'node:test';
import assert from 'node:assert/strict';
import { SKILL_DAMAGE_LIMITS } from '../../src/catalog/skillEffects';
import { SKILL_LEVEL_XP, type RosterSkillId } from '../../src/catalog/skillRoster';
import { fullSet, simulateFight, spentCharacter } from '../../src/lib/fightSim';
import { emptySkillbook, type Skillbook } from '../../src/lib/offline/skillbook';
import { totalStatPoints } from '../../src/utils/game/character';
import type { PlayerClassId } from '../../src/config/playerClasses';

// IDL-421: the damage check of the skill sim, pinned. A hero of level 42 in obsidian and a titan maul fights the boss of the sim (level 58) with Heal and Stun alone, with one skill at level 10 with both breakthroughs added in the third slot, and with the
// class skill, Comet and Flame Hand all in. The numbers are the sim's (`docs/generated/skill-sim.md`): same hero, same seeds, so a change of a skill that pushes it past the limits fails here before the sim report is read.

const HERO = 42;
const BOSS_LEVEL = 58;
const RUNS = 12;
const SHARED: RosterSkillId[] = ['flame_hand', 'poison', 'evil_eye', 'comet', 'starburst'];
const CLASS_SKILL: Record<string, RosterSkillId> = { warrior: 'whirlwind', paladin: 'jade_spire', ranger: 'chain_orbs', mage: 'void_meteor' };

const hero = () => {
	const points = totalStatPoints(HERO);
	const intelligence = Math.round(points * 0.15);
	const strength = Math.round((points - intelligence) * 0.55);
	return spentCharacter({ strength, intelligence, vitality: points - intelligence - strength });
};
/** The loadout, with the skills in `levelled` (default: all) at level 10 with both breakthroughs and the others at level 1 */
const maxed = (loadout: RosterSkillId[], levelled: RosterSkillId[] = loadout): Skillbook => ({
	...emptySkillbook(),
	unlocked: SHARED,
	xp: Object.fromEntries(levelled.map((id) => [id, SKILL_LEVEL_XP[9]])),
	stage: Object.fromEntries(levelled.map((id) => [id, 2])),
	loadout: [...loadout, null, null].slice(0, 3),
});
/** The mean time of the won fights against the boss (the sim's seeds) */
const meanTime = (cls: PlayerClassId, skillbook?: Skillbook): number => {
	let wins = 0;
	let time = 0;
	for (let i = 0; i < RUNS; i++) {
		const r = simulateFight({
			equipment: fullSet('obsidian', 'titan_maul'),
			character: hero(),
			level: HERO,
			monster: { type: 'bossGreatAuroch', level: BOSS_LEVEL },
			playerClass: cls,
			skillbook,
			seed: `skill-sim-${cls}-bossGreatAuroch-${i}`,
		});
		if (r.won) {
			wins++;
			time += r.timeSec;
		}
	}
	assert.ok(wins >= RUNS / 2, `${cls}: the boss is beatable in the check (${wins} of ${RUNS})`);
	return time / wins;
};
const extra = (base: number, withSkill: number): number => (base / withSkill - 1) * 100;

for (const cls of ['warrior', 'mage'] as const) {
	test(`${cls}: no skill adds more than the limit to a boss fight alone, and the all-in loadout stays inside its own`, () => {
		const base = meanTime(cls);
		for (const id of [CLASS_SKILL[cls], ...SHARED]) {
			const e = extra(base, meanTime(cls, maxed(['heal', 'stun', id], [id])));
			assert.ok(e <= SKILL_DAMAGE_LIMITS.oneSkillPct, `${id}: +${e.toFixed(0)}% is over ${SKILL_DAMAGE_LIMITS.oneSkillPct}%`);
		}
		const all = extra(base, meanTime(cls, maxed([CLASS_SKILL[cls], 'comet', 'flame_hand'])));
		assert.ok(all <= SKILL_DAMAGE_LIMITS.allInPct, `all in: +${all.toFixed(0)}% is over ${SKILL_DAMAGE_LIMITS.allInPct}%`);
		assert.ok(all > 5, 'and the skills are worth wearing');
	});
}
