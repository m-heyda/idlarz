// Rebirth and the Ember shop: effects, costs, gain and the rebirth requirements (part of the former utils/gameUtils.ts, split in IDL-15).
import { CASTLE_X, CASTLE_Y } from '@/config/castle';
import { EMBER_TAILS, EMBER_UPGRADES, REBIRTH, SHOP_VERSION, type EmberUpgradeId } from '@/config/rebirth';
import { emberEffect, emberLevel } from '@/utils/game/emberEffects';
import { INITIAL_RESOURCES } from '@/config/economy';
import { classPassives } from '@/lib/classPassives';
import { gearTileDiscountPct } from '@/lib/gearEconomy';
import { idolEconomy } from '@/lib/idolEconomy';
import type { CharacterStats, Equipment, GameState, PrestigeState, Resources } from '@/types/game';
import { getTile } from '@/utils/world';
import { merchantEffect, type MerchantUpgrades } from '@/utils/game/merchant';
import { economyTiles } from '@/utils/game/tiles';

export const EMPTY_PRESTIGE: PrestigeState = { rebirths: 0, legacyPoints: 0, legacyEarned: 0, upgrades: {}, shopVersion: SHOP_VERSION };

export { emberEffect, emberLevel, emberOwned } from '@/utils/game/emberEffects';

/**
 * Base gold per second a new run starts with from the Starting Treasury (0 without it): 1, 5, 10, 20, 35 by level. It replaces the realm's base gold (`BASE_GENERATION_RATES.gold`)
 * when it is higher, and every multiplier (castle, Embers, Foreman, gear) counts from there.
 */
export const emberStartGold = (prestige: PrestigeState | undefined): number => {
	const steps = EMBER_UPGRADES.startgold.steps;
	return steps[Math.min(emberLevel(prestige, 'startgold'), steps.length - 1)] ?? 0;
};

/**
 * Cost in Embers of buying the next level of an upgrade, given its current level. Past the maximum (the tail of Eternal Tithe and Overseer, {@link EMBER_TAILS}) the last finite price grows by the tail's `costGrowth` per level.
 *
 * @category Progression/Ember shop
 * @order 2
 * @formula
 * cost of level N+1 = ceil(baseCost x costGrowth^N) Embers                                             N < maxLevel
 * cost of level N+1 = ceil(baseCost x costGrowth^(maxLevel - 1) x tail.costGrowth^(N - maxLevel + 1))    N >= maxLevel (tail)
 */
export const emberUpgradeCost = (id: EmberUpgradeId, currentLevel: number): number => {
	const { baseCost, costGrowth, maxLevel } = EMBER_UPGRADES[id];
	const tail = EMBER_TAILS[id];
	if (!tail || currentLevel < maxLevel) return Math.ceil(baseCost * Math.pow(costGrowth, currentLevel));
	return Math.ceil(baseCost * Math.pow(costGrowth, maxLevel - 1) * Math.pow(tail.costGrowth, currentLevel - maxLevel + 1));
};

/** Points spent on shop levels so far. */
export const emberSpent = (upgrades: PrestigeState['upgrades']): number => {
	let spent = 0;
	(Object.keys(EMBER_UPGRADES) as EmberUpgradeId[]).forEach((id) => {
		for (let level = 0; level < (upgrades[id] ?? 0); level++) spent += emberUpgradeCost(id, level);
	});
	return spent;
};

/**
 * The income bonus (0.5 = +50 %) that `earned` Embers ever earned give: linear when `incomeExponent` is 1, flatter when it is below 1.
 *
 * Folded into the income modifier of every resource ({@link calculateResourceBreakdown}). Spending Embers never lowers it, because it counts the Embers ever earned.
 *
 * @category Progression/Rebirth
 * @order 3
 * @formula
 * income bonus = 0.12 x (Embers ever earned)^0.6          multiplier = 1 + bonus
 */
export const emberIncomeBonus = (earned: number): number => REBIRTH.incomePerPoint * Math.pow(Math.max(0, earned), REBIRTH.incomeExponent);

export const emberIncomeMultiplier = (prestige: PrestigeState | undefined): number => 1 + emberIncomeBonus(prestige?.legacyEarned ?? 0);

/**
 * Percent off tile cost: Charisma plus Thrift, capped.
 *
 * The tile discount in percent: Charisma (0.5% per point, at most 25%) + Thrift (2% per level, Ember shop) + Bulk Discount (1% per level, merchant) + the Warrior's class passive (3 points) + the worn gear's Tile Discount (cape and neck of G4 and up, at most 10 points, IDL-176), capped at 45% (`REBIRTH.discountCapPercent`) plus 3 points per Treasury Charter level (Ember shop, 75% at level 10) and never above 80% (`REBIRTH.discountMaxPercent`).
 * The Paragon upgrade Tile discount (up to 10 points) is in the same sum and under the same cap. Buildings take Thrift only.
 *
 * @category Economy/Tiles
 * @order 4
 * @formula
 * discount% = min(min(80, 45 + 3 x Treasury Charter level), min(25, 0.5 x Charisma) + 2 x Thrift level + 1 x Bulk Discount level + class tile discount + min(10, gear Tile Discount))
 */
export const effectiveTileDiscount = (
	stats: Pick<CharacterStats, 'tileCostDiscount'>,
	prestige: PrestigeState | undefined,
	merchant?: MerchantUpgrades,
	playerClass?: unknown,
	equipment?: Equipment,
	/** The Paragon Tile discount upgrade's points (`paragonBonuses(spent).tileDiscount`): added under the same cap */
	paragonPct = 0,
): number =>
	Math.min(
		stats.tileCostDiscount +
			emberEffect(prestige, 'thrift') * 100 +
			merchantEffect(merchant, 'bulk') +
			classPassives(playerClass).tileDiscountPct +
			gearTileDiscountPct(equipment) +
			paragonPct,
		tileDiscountCap(prestige),
	);

/** The most percent a tile can be cheaper: 45 plus 3 per Treasury Charter level (Ember shop, 75 at level 10), never above `REBIRTH.discountMaxPercent` (80). */
export const tileDiscountCap = (prestige: PrestigeState | undefined): number =>
	Math.min(REBIRTH.discountMaxPercent, REBIRTH.discountCapPercent + emberEffect(prestige, 'charter'));

/** Resources a new run starts with: the usual start plus the Provisions bundles. */
export const startingResources = (prestige: PrestigeState | undefined): Resources => {
	const out: Resources = { ...INITIAL_RESOURCES };
	const bundles = emberEffect(prestige, 'provisions');
	Object.entries(EMBER_UPGRADES.provisions.bundle).forEach(([resource, amount]) => {
		out[resource as keyof Resources] = (out[resource as keyof Resources] ?? 0) + (amount || 0) * bundles;
	});
	return out;
};

/**
 * Embers a rebirth gives: the castle and territory formula, plus the Ancestral Tithe's bonus, times the Molten Heart Obelisk's.
 *
 * `REBIRTH.gain`: `gainScale` 3, `castleExponent` 1.3, `tileExponent` 0.65, `surplusPerTile` 0.03. The Ancestral Tithe merchant upgrade adds +5% per level and the Eternal Tithe Ember upgrade +50% per level (added together).
 * The Molten Heart Obelisk (the Lava Fields' Idol, rebirth 6 on, IDL-371) is its own multiplier: +3 % per level (`IDOL_RULES.emberPerLevel`, `idolEmberPct` from `idolEconomy(...).emberPct`).
 *
 * @category Progression/Rebirth
 * @order 2
 * @formula
 * base = floor(3 x (castle level - 5)^1.3 x ((tiles / 10)^0.65 + 0.03 x max(0, tiles - tilesNeeded)))
 * gain = floor(base x (1 + 0.05 x Ancestral Tithe level + 0.5 x Eternal Tithe level) x (1 + 0.03 x Molten Heart Obelisk level))
 */
export const emberGain = (castleLevel: number, tiles: number, merchant?: MerchantUpgrades, rebirths = 0, prestige?: PrestigeState, idolEmberPct = 0): number =>
	Math.floor(
		REBIRTH.gain(castleLevel, tiles, rebirths) *
			(1 + merchantEffect(merchant, 'tithe') + emberEffect(prestige, 'tithe')) *
			(1 + Math.max(0, idolEmberPct) / 100),
	);

interface RebirthRequirement {
	id: 'castle' | 'tiles' | 'idle';
	label: string;
	/** What the player has now / needs (for 'idle': 1 when no castle upgrade is running, 0 while one is) */
	current: number;
	needed: number;
	met: boolean;
}

interface RebirthStatus {
	castleLevel: number;
	/** Purchased tiles + 1: the free starting ring does not count (economyTiles) */
	ownedTiles: number;
	/** Embers a rebirth would give right now */
	gain: number;
	requirements: RebirthRequirement[];
	canRebirth: boolean;
}

/**
 * Can the player rebirth, and if not what is missing. The header button, the rebirth window and the store's `rebirth`
 * all read this one function, so what the tooltip promises is what the action checks.
 *
 * @category Progression/Rebirth
 * @order 4
 * @formula
 * can rebirth = castle level >= 6  and  economyTiles >= 400 + 50 x rebirths  and  no castle upgrade running  and  Embers gained >= 1
 */
export const rebirthStatus = (
	state: Pick<GameState, 'tiles' | 'freeTiles' | 'castleUpgrade' | 'merchantUpgrades' | 'prestige'> & Partial<Pick<GameState, 'idolLevels'>>,
): RebirthStatus => {
	const castleTile = getTile(state.tiles, CASTLE_X, CASTLE_Y);
	const castleLevel = castleTile && castleTile.biome === 'castle' ? (castleTile.level ?? 1) : 0; // 0: no castle (lost)
	const ownedTiles = economyTiles(state.tiles, state.freeTiles);
	const tilesNeeded = REBIRTH.tilesNeeded(state.prestige.rebirths);
	const gain = emberGain(
		castleLevel,
		ownedTiles,
		state.merchantUpgrades,
		state.prestige.rebirths,
		state.prestige,
		idolEconomy(state.tiles, state.idolLevels).emberPct,
	);
	const idle = !state.castleUpgrade;
	const requirements: RebirthRequirement[] = [
		{
			id: 'castle',
			label: `Castle level ${REBIRTH.minCastleLevel}`,
			current: castleLevel,
			needed: REBIRTH.minCastleLevel,
			met: castleLevel >= REBIRTH.minCastleLevel,
		},
		{
			id: 'tiles',
			label: `${tilesNeeded} tiles`,
			current: ownedTiles,
			needed: tilesNeeded,
			met: ownedTiles >= tilesNeeded,
		},
		{ id: 'idle', label: 'No castle upgrade in progress', current: idle ? 1 : 0, needed: 1, met: idle },
	];
	return { castleLevel, ownedTiles, gain, requirements, canRebirth: requirements.every((r) => r.met) && gain >= 1 };
};
