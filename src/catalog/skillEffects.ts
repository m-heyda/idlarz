// The timing of the Skills v2 effects (IDL-417). Pure data: the numbers of a skill itself (power, cooldown, mana) are `SKILL_ROSTER` in catalog/skillRoster.ts; these are the seconds an effect lasts.
// Every number is a placeholder for the skill sims (IDL-421).

/**
 * How long the effect of a skill lasts or waits, in seconds, by effect kind. A damage effect is always a multiple of the hero's frozen hit (`PlayerProfile.hit`), which already carries the gear, Idol and Paragon damage caps
 * (`docs/BONUSES.md`), so a skill cannot go past the damage bracket; the Bestiary mastery bonus and the monster's armor apply as they do to a swing (a burn or a poison ignores armor, as the legendary Burn does).
 *
 * @category Combat/Potions and skills
 * @order 7
 * @formula
 * burn, poison   = power x hit x swings a second x (1 + mastery%) per second, for burnSec / poisonSec     (ignores armor, never resisted, a new cast replaces the old one)
 * curse          = the monster's hits do (1 - power) of their damage for curseSec        (the monster's stunResist can resist it, as it can a stun)
 * ward           = absorbs up to power x max HP for wardSec, before the hero's HP
 * hit (Comet)    = power x hit once, armor and mastery as a swing, no crit
 * delayed hit    = power x hit, landing delayedHitSec after the cast
 * double strike  = one swing, then a second at power x hit, each rolling crit
 * attack speed   = +power % swings per second for hasteSec
 * crit boost     = +power crit chance points for focusSec
 */
export const SKILL_EFFECT_SEC = {
	burnSec: 8,
	poisonSec: 12,
	curseSec: 10,
	wardSec: 15,
	delayedHitSec: 3,
	hasteSec: 8,
	focusSec: 10,
} as const;

/**
 * The damage check of the skill sim (IDL-421, `npm run skill-sim`, pinned by `tests/combat/skillDamageCheck.test.ts`): with a skill at level 10 with both breakthroughs in the third slot (Heal and Stun in the first two), a boss fight takes at most `oneSkillPct` %
 * less time than with Heal and Stun alone (extra damage = baseline time over time, minus one); with the class skill, Comet and Flame Hand together (no Heal, no Stun), at most `allInPct` %.
 *
 * @category Combat/Potions and skills
 * @order 9
 */
export const SKILL_DAMAGE_LIMITS = { oneSkillPct: 25, allInPct: 45, healStunWinPct: 30 } as const;
