import type { RosterSkillId } from './skillRoster';

// The breakthroughs of Skills v2 (IDL-418, behaviours decided 2026-12-01 in IDL-353): every skill has two, at skill level 4 and 8, each a new behaviour on top of the skill's effect. Pure data: the fight engine (`castRoster` and friends in
// lib/offline/fightSteps.ts) reads the numbers of the stages a skill has reached; the Skills tab shows the texts. Every number is a placeholder for the skill sims (IDL-421); the least sure ones are Heal B2, Evil Eye B2 and Void Meteor B2.

/** The numbers a breakthrough can set (all optional; a stage adds to the ones before it, a later value replaces an earlier one) */
export interface BreakNumbers {
	/** Heal: this % of the heal also arrives over `healTailSec` seconds (in a fight) */
	healTailPct: number;
	healTailSec: number;
	/** Heal: the part of a heal that would overflow past full HP becomes a ward of this % of it */
	overhealWardPct: number;
	/** Stun: while the monster is stunned it takes this % more damage from the hero */
	stunExposePct: number;
	/** Stun and Chain Orbs: the monster's attacks are this % slower for this many seconds (after the stun ends, for Stun) */
	slowPct: number;
	slowSec: number;
	/** Flame Hand: the burn lasts this many seconds longer, and a burning monster takes this % more damage from the hero */
	burnExtraSec: number;
	burnExposePct: number;
	/** Poison: up to this many stacks (each cast adds one, the duration refreshes), the poison lasts this many seconds, and a poisoned monster has this % less armor */
	poisonStacks: number;
	poisonSec: number;
	poisonArmorCutPct: number;
	/** Evil Eye: the curse is this many times as deep, and the cursed monster cannot crit (1 = yes) */
	curseDeeper: number;
	curseNoCrit: number;
	/** Comet: a monster below `cometBelowPct` % HP takes this % more, and a kill refunds this % of the cooldown */
	cometBelowPct: number;
	cometFinishPct: number;
	cometRefundPct: number;
	/** Starburst: crit damage rises by this %, and each crit gives this much mana */
	focusCritDmgPct: number;
	focusManaPerCrit: number;
	/** Whirlwind: a second burst of half the length follows (1 = yes), and the hero heals this % of the damage dealt during it */
	hasteRebound: number;
	hasteLeechPct: number;
	/** Jade Spire: the ward reflects this % of the damage it absorbs, and renews once when it breaks, with this % of its first strength */
	wardReflectPct: number;
	wardRenewPct: number;
	/** Chain Orbs: a third strike of this share of a hit */
	thirdStrike: number;
	/** Void Meteor: the meteor lands after this many seconds, and leaves a burn of this share of the hero's damage per second for `meteorBurnSec` seconds */
	meteorDelaySec: number;
	meteorBurnShare: number;
	meteorBurnSec: number;
}

/** What a skill gains at a breakthrough: the numbers and the line the Skills tab shows */
export type BreakEffect = Partial<BreakNumbers> & { text: string };

/**
 * A monster takes at most this many % more damage from the hero because of what the skills did to it (Stun's exposure and Flame Hand's burn, added together): a bracket of its own, so no stack of skills outruns the damage caps.
 *
 * @category Combat/Potions and skills
 * @order 8
 */
export const SKILL_EXPOSE_CAP_PCT = 30;

const T = {
	healTailPct: 50,
	healTailSec: 5,
	overhealWardPct: 50,
	stunExposePct: 20,
	dazePct: 30,
	dazeSec: 6,
	burnExtraSec: 4,
	burnExposePct: 10,
	poisonStacks: 3,
	poisonSec: 24,
	poisonArmorCutPct: 10,
	curseDeeper: 1.5,
	cometBelowPct: 30,
	cometFinishPct: 50,
	cometRefundPct: 50,
	focusCritDmgPct: 25,
	focusManaPerCrit: 2,
	hasteLeechPct: 10,
	wardReflectPct: 30,
	wardRenewPct: 50,
	thirdStrike: 0.6,
	orbSlowPct: 25,
	orbSlowSec: 6,
	meteorDelaySec: 1.5,
	meteorBurnShare: 0.2,
	meteorBurnSec: 6,
} as const;

/** The two breakthroughs of every skill, in order (the first at skill level 4, the second at 8). */
export const SKILL_BREAKTHROUGHS: Readonly<Record<RosterSkillId, readonly [BreakEffect, BreakEffect]>> = {
	heal: [
		{ healTailPct: T.healTailPct, healTailSec: T.healTailSec, text: `${T.healTailPct}% of the heal also arrives over ${T.healTailSec} s.` },
		{ overhealWardPct: T.overhealWardPct, text: `Healing past full HP becomes a ward worth ${T.overhealWardPct}% of the overflow.` },
	],
	stun: [
		{ stunExposePct: T.stunExposePct, text: `A stunned monster takes ${T.stunExposePct}% more damage.` },
		{ slowPct: T.dazePct, slowSec: T.dazeSec, text: `The monster is dazed after the stun: ${T.dazePct}% slower attacks for ${T.dazeSec} s.` },
	],
	flame_hand: [
		{ burnExtraSec: T.burnExtraSec, text: `The burn lasts ${T.burnExtraSec} s longer.` },
		{ burnExposePct: T.burnExposePct, text: `A burning monster takes ${T.burnExposePct}% more damage from your hits.` },
	],
	poison: [
		{ poisonStacks: T.poisonStacks, poisonSec: T.poisonSec, text: `Stacks up to ${T.poisonStacks} times and lasts ${T.poisonSec} s.` },
		{ poisonArmorCutPct: T.poisonArmorCutPct, text: `A poisoned monster has ${T.poisonArmorCutPct}% less armor.` },
	],
	evil_eye: [
		{ curseDeeper: T.curseDeeper, text: `A deeper curse: ${T.curseDeeper} times as strong.` },
		{ curseNoCrit: 1, text: 'A cursed monster cannot crit.' },
	],
	comet: [
		{ cometBelowPct: T.cometBelowPct, cometFinishPct: T.cometFinishPct, text: `Hits ${T.cometFinishPct}% harder a monster below ${T.cometBelowPct}% HP.` },
		{ cometRefundPct: T.cometRefundPct, text: `A kill refunds ${T.cometRefundPct}% of the cooldown.` },
	],
	starburst: [
		{ focusCritDmgPct: T.focusCritDmgPct, text: `The boost also raises crit damage by ${T.focusCritDmgPct}%.` },
		{ focusManaPerCrit: T.focusManaPerCrit, text: `Each crit gives ${T.focusManaPerCrit} mana.` },
	],
	whirlwind: [
		{ hasteRebound: 1, text: 'A second burst of half the length follows the first.' },
		{ hasteLeechPct: T.hasteLeechPct, text: `Hits heal you for ${T.hasteLeechPct}% of the damage during the burst.` },
	],
	jade_spire: [
		{ wardReflectPct: T.wardReflectPct, text: `The ward reflects ${T.wardReflectPct}% of the damage it absorbs.` },
		{ wardRenewPct: T.wardRenewPct, text: `The ward renews once when it breaks, at ${T.wardRenewPct}% strength.` },
	],
	chain_orbs: [
		{ thirdStrike: T.thirdStrike, text: `A third strike of ${Math.round(T.thirdStrike * 100)}% of a hit.` },
		{ slowPct: T.orbSlowPct, slowSec: T.orbSlowSec, text: `The orbs slow the monster's attacks by ${T.orbSlowPct}% for ${T.orbSlowSec} s.` },
	],
	void_meteor: [
		{ meteorDelaySec: T.meteorDelaySec, text: `The meteor lands after ${T.meteorDelaySec} s.` },
		{
			meteorBurnShare: T.meteorBurnShare,
			meteorBurnSec: T.meteorBurnSec,
			text: `The meteor leaves a burn: ${Math.round(T.meteorBurnShare * 100)}% of your damage a second for ${T.meteorBurnSec} s.`,
		},
	],
};

/** The numbers a skill has at a breakthrough stage (0, 1 or 2): the stages up to it laid on top of each other. Stage 0 is empty. */
export const breakNumbers = (id: RosterSkillId, stage: number): Partial<BreakNumbers> => {
	const out: Partial<BreakNumbers> = {};
	for (const effect of SKILL_BREAKTHROUGHS[id].slice(0, Math.max(0, Math.min(2, Math.floor(stage))))) {
		for (const [key, value] of Object.entries(effect)) if (key !== 'text') (out as Record<string, number>)[key] = value as number;
	}
	return out;
};
