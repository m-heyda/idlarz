import type { SkillSchool } from './skillMaterials';
import type { PlayerClassId } from '@/config/playerClasses';

// The Skills v2 roster as data (IDL-415, decided 2026-12-01 in IDL-352/353/359): eleven skills, each with base numbers and a growth per level (1 to 10), the character levels the slots open at, and the breakthrough levels. Pure data: no server and no store imports.
// The fight engine casts the new skills at their level (IDL-417, `castRoster` in lib/offline/fightSteps.ts) and a skill is cast only from a slot of the loadout, which `/api/skills` sets (IDL-420); Heal and Stun keep their numbers at level 1 (`catalog/skills.ts`).
// The numbers are set with the skill sim (`npm run skill-sim`, IDL-421): XP pace, the damage check and the mana the skills cost; change one and read the report.

/** The eleven skills. The first two exist today and are never renamed; the rest are new (ids append-only: they name keys of the ledger). */
export type RosterSkillId =
	| 'heal'
	| 'stun'
	| 'flame_hand'
	| 'poison'
	| 'evil_eye'
	| 'comet'
	| 'starburst'
	| 'whirlwind'
	| 'jade_spire'
	| 'chain_orbs'
	| 'void_meteor';

/**
 * What a skill does. The `power` of a skill is the number of its effect, in the unit of its kind (growing per level): heal the share of max HP, stun seconds, burn and poison the share of the hero's damage per second (a hit times the swings a second), curse the share of
 * damage the monster loses, hit the multiple of a hit, critBoost crit chance points, attackSpeed percent, ward the share of max HP it absorbs, doubleStrike the share of a hit the second strike deals, delayedHit the multiple of a hit.
 */
export type SkillEffect = 'heal' | 'stun' | 'burn' | 'poison' | 'curse' | 'hit' | 'critBoost' | 'attackSpeed' | 'ward' | 'doubleStrike' | 'delayedHit';

export interface RosterSkill {
	id: RosterSkillId;
	name: string;
	/** `shared`: any class, unlocked with a character level and a core of its school; `class`: the one skill of a class, available from level 1 */
	kind: 'shared' | 'class';
	/** The class a class skill belongs to */
	playerClass?: PlayerClassId;
	/** Character level that unlocks a shared skill (a class skill has none: level 1) */
	unlockLevel: number;
	/** The school of the core that unlocks a shared skill (a class skill needs none) */
	school: SkillSchool;
	effect: SkillEffect;
	/** Needs a live fight (Heal works anywhere) */
	fightOnly: boolean;
	/** At level 1 */
	base: { power: number; cooldownSec: number; manaCost: number };
	/** Growth per level above 1: the power rises by this share of the base, the cooldown falls by this share, the mana cost rises by this share */
	perLevel: { power: number; cooldown: number; mana: number };
	/** The picture, under public/pixel/ */
	icon: string;
}

const skill = (s: RosterSkill): RosterSkill => s;
const GROWTH = { cooldown: 0.02, mana: 0.03 } as const;

/** The roster, in the order the Skills tab lists it (shared by unlock level, then the class skills). */
export const SKILL_ROSTER: Readonly<Record<RosterSkillId, RosterSkill>> = {
	heal: skill({
		id: 'heal',
		name: 'Heal',
		kind: 'shared',
		unlockLevel: 5,
		school: 'body',
		effect: 'heal',
		fightOnly: false,
		base: { power: 0.25, cooldownSec: 12, manaCost: 20 },
		perLevel: { ...GROWTH, power: 0.03, cooldown: 0.01 }, // Heal and Stun grow gently: they are cast in every fight (IDL-425)
		icon: 'icons/skill_heal.png',
	}),
	stun: skill({
		id: 'stun',
		name: 'Stun',
		kind: 'shared',
		unlockLevel: 10,
		school: 'body',
		effect: 'stun',
		fightOnly: true,
		base: { power: 10, cooldownSec: 30, manaCost: 15 },
		perLevel: { ...GROWTH, power: 0.015, cooldown: 0.01 },
		icon: 'icons/skill_stun.png',
	}),
	flame_hand: skill({
		id: 'flame_hand',
		name: 'Flame Hand',
		kind: 'shared',
		unlockLevel: 25,
		school: 'fire',
		effect: 'burn',
		fightOnly: true,
		base: { power: 0.07, cooldownSec: 20, manaCost: 30 },
		perLevel: { power: 0.1, ...GROWTH },
		icon: '__reuse/skills/flame_hand.png',
	}),
	poison: skill({
		id: 'poison',
		name: 'Poison',
		kind: 'shared',
		unlockLevel: 30,
		school: 'poison',
		effect: 'poison',
		fightOnly: true,
		base: { power: 0.025, cooldownSec: 20, manaCost: 30 },
		perLevel: { power: 0.1, ...GROWTH },
		icon: '__reuse/skills/green_swirl.png',
	}),
	evil_eye: skill({
		id: 'evil_eye',
		name: 'Evil Eye',
		kind: 'shared',
		unlockLevel: 35,
		school: 'poison',
		effect: 'curse',
		fightOnly: true,
		base: { power: 0.25, cooldownSec: 35, manaCost: 35 },
		perLevel: { power: 0.05, ...GROWTH },
		icon: '__reuse/skills/evil_eye.png',
	}),
	comet: skill({
		id: 'comet',
		name: 'Comet',
		kind: 'shared',
		unlockLevel: 40,
		school: 'fire',
		effect: 'hit',
		fightOnly: true,
		base: { power: 2.2, cooldownSec: 40, manaCost: 50 },
		perLevel: { power: 0.08, ...GROWTH },
		icon: '__reuse/skills/comet.png',
	}),
	starburst: skill({
		id: 'starburst',
		name: 'Starburst',
		kind: 'shared',
		unlockLevel: 45,
		school: 'arcane',
		effect: 'critBoost',
		fightOnly: true,
		base: { power: 15, cooldownSec: 60, manaCost: 45 },
		perLevel: { power: 0.05, ...GROWTH },
		icon: '__reuse/skills/starburst.png',
	}),
	whirlwind: skill({
		id: 'whirlwind',
		name: 'Whirlwind',
		kind: 'class',
		playerClass: 'warrior',
		unlockLevel: 1,
		school: 'body',
		effect: 'attackSpeed',
		fightOnly: true,
		base: { power: 40, cooldownSec: 45, manaCost: 25 },
		perLevel: { power: 0.05, ...GROWTH },
		icon: '__reuse/skills/whirlwind.png',
	}),
	jade_spire: skill({
		id: 'jade_spire',
		name: 'Jade Spire',
		kind: 'class',
		playerClass: 'paladin',
		unlockLevel: 1,
		school: 'body',
		effect: 'ward',
		fightOnly: true,
		base: { power: 0.3, cooldownSec: 45, manaCost: 30 },
		perLevel: { power: 0.08, ...GROWTH },
		icon: '__reuse/skills/jade_spire.png',
	}),
	chain_orbs: skill({
		id: 'chain_orbs',
		name: 'Chain Orbs',
		kind: 'class',
		playerClass: 'ranger',
		unlockLevel: 1,
		school: 'arcane',
		effect: 'doubleStrike',
		fightOnly: true,
		base: { power: 0.35, cooldownSec: 30, manaCost: 25 },
		perLevel: { power: 0.06, ...GROWTH },
		icon: '__reuse/skills/chain_orbs.png',
	}),
	void_meteor: skill({
		id: 'void_meteor',
		name: 'Void Meteor',
		kind: 'class',
		playerClass: 'mage',
		unlockLevel: 1,
		school: 'arcane',
		effect: 'delayedHit',
		fightOnly: true,
		base: { power: 1.4, cooldownSec: 50, manaCost: 55 },
		perLevel: { power: 0.08, ...GROWTH },
		icon: '__reuse/skills/void_meteor.png',
	}),
};

export const ROSTER_IDS = Object.keys(SKILL_ROSTER) as RosterSkillId[];
export const isRosterSkillId = (value: unknown): value is RosterSkillId => typeof value === 'string' && Object.hasOwn(SKILL_ROSTER, value);

/** The two skills every existing character already has: they count as unlocked (nobody loses a skill), and an old save starts with them in slots 1 and 2. */
export const GRANDFATHERED_SKILLS: readonly RosterSkillId[] = ['heal', 'stun'];

/** The highest skill level */
export const SKILL_MAX_LEVEL = 10;

/** The character levels at which slot 1, 2 and 3 open (no gems, no rebirth gate). Slots 1 and 2 are where Heal and Stun unlock today. */
export const SKILL_SLOT_LEVELS: readonly number[] = [5, 10, 30];
export const SKILL_SLOTS = SKILL_SLOT_LEVELS.length;

/** The skill levels a breakthrough comes at: stage 1 at level 4, stage 2 at level 8 (paid with a tier 3 and a tier 4 core, IDL-418). */
export const SKILL_BREAKTHROUGH_LEVELS: readonly number[] = [4, 8];

/**
 * Skill XP (IDL-416). A cast that does something in a fight gives `perCooldownSec` XP for every second of the skill's cooldown, so casting every skill on cooldown gives the same XP per minute whichever skills are slotted.
 * The XP to the next level is `firstStep` for level 2 and rises geometrically (x1.5 per level), so {@link SKILL_LEVEL_XP} (the total XP a level needs) is a table derived from two numbers. Set by the skill sim (`npm run skill-sim`, IDL-421: a class skill is at level 3 when the hero reaches level 40; the sim states the pace). Placeholder until the skill XP sim
 * (IDL-421) checks the target: skills at level 2 to 3 by character level 40.
 *
 * @category Combat/Potions and skills
 * @order 5
 * @formula
 * XP per cast        = perCooldownSec x cooldown of the skill (seconds)      only when the cast did something in a fight
 * XP to level n + 1  = firstStep x growth^(n - 1)                            (n = 1 .. 9)
 * XP of level n      = sum of the steps below it
 */
export const SKILL_XP = { perCooldownSec: 1, firstStep: 8000, growth: 1.5 } as const;

/** The total skill XP each level needs (index n - 1 is level n; level 1 is 0) */
export const SKILL_LEVEL_XP: readonly number[] = (() => {
	const table = [0];
	for (let n = 2; n <= SKILL_MAX_LEVEL; n++) table.push(table[n - 2] + Math.round(SKILL_XP.firstStep * Math.pow(SKILL_XP.growth, n - 2)));
	return table;
})();

/** The level a skill with this much XP has (1 to {@link SKILL_MAX_LEVEL}; a bad number reads as level 1). */
export const skillLevelOfXp = (xp: number): number => {
	if (!Number.isFinite(xp) || xp <= 0) return 1;
	let level = 1;
	for (let n = 2; n <= SKILL_MAX_LEVEL; n++) if (xp >= SKILL_LEVEL_XP[n - 1]) level = n;
	return level;
};

/**
 * The most XP a skill can hold while it is at breakthrough `stage`: it stops filling just under the next level at the breakthrough levels (4 and 8) until the breakthrough is paid (IDL-418), and at the XP of level 10 after the last.
 * Stage 0 holds a skill at level 4 with a full bar, stage 1 at level 8, stage 2 lets it reach level 10.
 */
export const skillXpCeiling = (stage: number): number =>
	stage >= SKILL_BREAKTHROUGH_LEVELS.length ? SKILL_XP_CAP : SKILL_LEVEL_XP[SKILL_BREAKTHROUGH_LEVELS[Math.max(0, Math.floor(stage))]] - 1;

/** The XP at which a skill is at its highest level: more is not counted. */
export const SKILL_XP_CAP: number = SKILL_LEVEL_XP[SKILL_MAX_LEVEL - 1];

/** How many slots a character of this level has (0 to 3). */
export const skillSlotsAt = (heroLevel: number): number => SKILL_SLOT_LEVELS.filter((level) => heroLevel >= level).length;

/**
 * The numbers of a skill at a level: power, cooldown and mana cost. Level 1 is the base; the cooldown never falls under half of the base.
 *
 * @category Combat/Potions and skills
 * @order 6
 * @formula
 * power    = base.power x (1 + perLevel.power x (level - 1))
 * cooldown = base.cooldownSec x max(0.5, 1 - perLevel.cooldown x (level - 1))
 * mana     = base.manaCost x (1 + perLevel.mana x (level - 1))
 */
export const skillAtLevel = (id: RosterSkillId, level: number): { power: number; cooldownSec: number; manaCost: number } => {
	const def = SKILL_ROSTER[id];
	const steps = Math.min(SKILL_MAX_LEVEL, Math.max(1, Math.floor(level))) - 1;
	return {
		power: def.base.power * (1 + def.perLevel.power * steps),
		cooldownSec: def.base.cooldownSec * Math.max(0.5, 1 - def.perLevel.cooldown * steps),
		manaCost: def.base.manaCost * (1 + def.perLevel.mana * steps),
	};
};
