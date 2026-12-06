// What the Ember shop levels of a save are worth: the one place a shop effect is read. Kept apart from utils/game/rebirth.ts so the merchant helpers can read Ember effects without an import cycle.
import { EMBER_REQUIRES, EMBER_RETIRED, EMBER_TAILS, EMBER_UPGRADES, type EmberUpgradeId } from '@/config/rebirth';
import { HARD_LIMITS } from '@/config/limits';
import type { PrestigeState } from '@/types/game';

export const emberLevel = (prestige: PrestigeState | undefined, id: EmberUpgradeId): number => prestige?.upgrades?.[id] ?? 0;

/** Levels an upgrade sells past its maximum (its endless tail, {@link EMBER_TAILS}): up to `HARD_LIMITS.emberUpgradeLevel` in all, 0 for an upgrade without one. */
export const emberTailLevels = (id: EmberUpgradeId): number => (EMBER_TAILS[id] ? Math.max(0, HARD_LIMITS.emberUpgradeLevel - EMBER_UPGRADES[id].maxLevel) : 0);

/** The highest level an upgrade can reach: its maximum plus its tail. */
export const emberTopLevel = (id: EmberUpgradeId): number => EMBER_UPGRADES[id].maxLevel + emberTailLevels(id);

/**
 * What `level` levels of an upgrade are worth: `effectPerLevel` per level up to the maximum, then `stepFraction` of that per tail level ({@link EMBER_TAILS}), never past {@link emberTopLevel}. 0 for a retired upgrade.
 *
 * @category Progression/Ember shop
 * @order 4
 * @formula
 * effect(L) = min(L, maxLevel) x effectPerLevel + min(max(0, L - maxLevel), tail levels) x effectPerLevel x stepFraction
 */
export const emberEffectAt = (id: EmberUpgradeId, level: number): number => {
	if (EMBER_RETIRED.has(id)) return 0;
	const { maxLevel, effectPerLevel } = EMBER_UPGRADES[id];
	const lvl = Math.max(0, Math.floor(level) || 0);
	const tail = Math.min(Math.max(0, lvl - maxLevel), emberTailLevels(id));
	return Math.min(lvl, maxLevel) * effectPerLevel + tail * effectPerLevel * (EMBER_TAILS[id]?.stepFraction ?? 0);
};

/** Effect of a shop upgrade as a fraction (or, for Provisions, as a number of starting bundles). */
export const emberEffect = (prestige: PrestigeState | undefined, id: EmberUpgradeId): number => emberEffectAt(id, emberLevel(prestige, id));

/** Whether a one-time shop upgrade (Potion Reflex, Eternal Vigil, Imperial Decree) is owned. */
export const emberOwned = (prestige: PrestigeState | undefined, id: EmberUpgradeId): boolean =>
	(emberLevel(prestige, id) > 0 || (prestige?.grants?.includes(id) ?? false)) && !EMBER_RETIRED.has(id);

/** The upgrade still missing before `id` can be bought (it has to be at its maximum), or null. */
export const emberLockedBy = (prestige: PrestigeState | undefined, id: EmberUpgradeId): EmberUpgradeId | null => {
	const needed = EMBER_REQUIRES[id];
	return needed && emberLevel(prestige, needed) < EMBER_UPGRADES[needed].maxLevel ? needed : null;
};
