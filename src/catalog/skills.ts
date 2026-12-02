// Skills: the things a character can cast with mana. Data only; the rules (damage-free, so nothing here touches the click combat)
// live in lib/skills.ts and the store's `castSkill`. Every number is here, and the tooltips are built from them.

export type SkillId = 'heal' | 'stun';

export interface SkillDef {
	id: SkillId;
	name: string;
	/** Character level that unlocks it */
	unlockLevel: number;
	manaCost: number;
	cooldownSec: number;
	/** Needs an open fight (Heal works anywhere) */
	fightOnly: boolean;
	/** Heal: share of max HP restored before the bonuses */
	healFraction?: number;
	/** Stun: seconds the monster's attack timer is frozen */
	stunSec?: number;
}

/**
 * Potions and skills.
 *
 * - Potions (`healHp` in the item catalog): Minor Healing 35 HP, Greater Healing 90 HP; they work in and out of fights, share an 8 s cooldown inside a fight (`COMBAT.potionCooldownSec`), cannot be drunk at full HP. Hotkeys 1-3 are requests the server checks.
 * - Skills, mana spent on cast, cooldown after: **Heal** (level 5, 20 mana, 12 s) restores `25% of max HP x (1 + magic damage% / 100) x (1 + Spell Power / 100)` in or out of a fight ({@link healAmount});
 *   **Stun** (level 10, 15 mana, 30 s) freezes the monster's attack timer for 10 s, fights only; the monster's `stunResist` % can make it fail (mana and cooldown are still spent).
 * - **Auto-use** (switch, default on; a fixed preset in `COMBAT.auto`, {@link autoUse}): a potion below 40% HP (best fit for the missing HP), then the skills of the loadout in slot order, each with its own built-in trigger and its own per-slot Auto (IDL-419, `skillbook.auto`): Heal below 50%, Stun whenever it is ready, Jade Spire's ward below 70% with none up, the other skills whenever ready and not already working.
 *
 * Nothing else is learned or levelled **in a fight yet**. Skills v2 (IDL-415) has its data in place: the eleven-skill roster with levels 1 to 10, the slots (character levels 5, 10 and 30) and the breakthrough levels are `catalog/skillRoster.ts`; the account's XP, unlocks, loadout and Auto per slot are the `skillbook` of the ledger's lifetime stats (`lib/offline/skillbook.ts`), which survives a rebirth. `SKILLS` above are the numbers at level 1; the engine casts Heal and Stun at their level like every skill (IDL-425: `skillAtLevel`, a gentler growth than the others, +3% heal and +1.5% stun seconds per level, cooldown -1%, mana +3%). A cast that does something in a fight already gives skill XP (`earnSkillXp` in `lib/offline/fightSteps.ts`, IDL-416: Heal if it healed in a fight, Stun if it was not resisted; XP scales with the cooldown, `SKILL_XP`). The engine also casts the nine new skills (`castRoster` in `lib/offline/fightSteps.ts`, IDL-417: burn, poison, curse, ward, delayed hit, double strike, attack speed burst, crit boost and Comet's one big hit; the effects on the open fight are `FightRecord.skillFx`, the timings `catalog/skillEffects.ts`), at the skill's level, and a skill is cast by hand (or by Auto) only from a slot of the loadout the hero has open (`loadoutOf`). The loadout, Auto per slot and the unlock of a shared skill with a core are changed through `/api/skills` (`skillsStep` in `lib/offline/online.ts`, IDL-420), outside a fight; the skillbook rides on every online answer (`SkillsReport`). Each skill has two breakthroughs, at skill levels 4 and 8 (`SKILL_BREAKTHROUGHS` in `catalog/skillBreakthrough.ts`, IDL-418): a new behaviour each, read by the engine from the stage the skill has reached (`skillStage`), so a skill at stage 0 plays exactly as before; the spend that raises a stage comes with the Skills tab. Four classes (warrior, paladin, ranger, mage) give a portrait, a name (`PLAYER_CLASSES`) and two passives each (`CLASS_PASSIVES`, lib/classPassives.ts).
 *
 * @category Combat/Potions and skills
 */
export const SKILLS: Record<SkillId, SkillDef> = {
	heal: { id: 'heal', name: 'Heal', unlockLevel: 5, manaCost: 20, cooldownSec: 12, fightOnly: false, healFraction: 0.25 },
	stun: { id: 'stun', name: 'Stun', unlockLevel: 10, manaCost: 15, cooldownSec: 30, fightOnly: true, stunSec: 10 },
};

/** The picture of each skill (Hero window and fight window): files in public/pixel/icons/ (`skill_heal`, `skill_stun` in config/pixelIcons.ts) */
export const SKILL_ICONS: Record<SkillId, string> = { heal: '/pixel/icons/skill_heal.png', stun: '/pixel/icons/skill_stun.png' };

/** The order they show in (hotkeys 4 and 5 in a fight). */
export const SKILL_IDS: readonly SkillId[] = ['heal', 'stun'];

const pct = (fraction: number) => `${Math.round(fraction * 100)}%`;

/** The static part of a tooltip, built from the numbers above so text and rules cannot drift apart. */
export const skillDescription = (skill: SkillDef): string =>
	skill.id === 'heal'
		? `Restores ${pct(skill.healFraction ?? 0)} of your max HP, more with Intelligence and Spell Power. Works in and out of fights.`
		: `Freezes the monster's attacks for ${skill.stunSec} s. Fights only.`;
