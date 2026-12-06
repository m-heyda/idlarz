// What buying a tile costs, and paying for it (part of the former utils/gameUtils.ts, split in IDL-15).
import { CASTLE_UPGRADE } from '@/config/castle';
import { RESOURCE_CAP, SCALING_CONFIG, TILE_RESOURCE_COST } from '@/config/economy';
import { PRICE_CURVE } from '@/config/rebirth';
import type { Resources, TileCost } from '@/types/game';

/**
 * How much more everything the price curve covers costs after `rebirths` rebirths ({@link PRICE_CURVE}): 1 up to rebirth 5, then growing with every rebirth. Never stored; a bad number (NaN, negative) counts as rebirth 0.
 *
 * @category Progression/Rebirth
 * @order 3
 * @formula
 * m(r) = 1                                                                          r <= PRICE_CURVE.from
 * m(r) = (1 + growth)^(min(r, driftFrom) - from) x (1 + drift)^max(0, r - driftFrom)   otherwise
 * @see PRICE_CURVE
 */
export const rebirthPriceMultiplier = (rebirths: number): number => {
	const { from, growth, drift, driftFrom } = PRICE_CURVE;
	const r = Number.isFinite(rebirths) ? Math.floor(rebirths) : 0;
	if (r <= from) return 1;
	return Math.pow(1 + growth, Math.min(r, driftFrom) - from) * Math.pow(1 + drift, Math.max(0, r - driftFrom));
};

/**
 * Everything buying the next tile costs, given how many tiles are owned, the Charisma discount (percent) and the rebirths done.
 *
 * `discountPercent` removes that percent from the gold and from every extra part ({@link effectiveTileDiscount} computes it). `rebirths` multiplies the whole price by {@link rebirthPriceMultiplier} (1 up to rebirth 5), never above {@link RESOURCE_CAP}.
 *
 * @category Economy/Tiles
 * @order 3
 * @formula
 * gold      = floor(min(tilePrice(n) x m(rebirths), RESOURCE_CAP) x (1 - discount / 100))
 * extra[k]  = floor(min(tilePrice(n) x m(rebirths), RESOURCE_CAP) x share[k] x (1 - discount / 100))   from TILE_RESOURCE_COST[k].from tiles
 * @see tilePrice, effectiveTileDiscount, TILE_RESOURCE_COST, rebirthPriceMultiplier
 */
export const calculateTileCost = (ownedTiles: number, discountPercent = 0, rebirths = 0): TileCost => {
	const keep = 1 - discountPercent / 100;
	const m = rebirthPriceMultiplier(rebirths);
	const base = m === 1 ? SCALING_CONFIG.costFormula(ownedTiles) : Math.min(SCALING_CONFIG.costFormula(ownedTiles) * m, RESOURCE_CAP);
	const resources: Partial<Resources> = {};
	TILE_RESOURCE_COST.forEach(({ from, resource, share }) => {
		if (ownedTiles >= from) resources[resource] = Math.floor(base * share * keep);
	});
	return { gold: Math.floor(base * keep), resources };
};

/**
 * What upgrading the castle from `fromLevel` to the next level costs after `rebirths` rebirths: the `CASTLE_UPGRADE.upgradeCosts` row, and from `PRICE_CURVE.castleFromLevel` up (the Castle Expansion steps to levels 11 to 15) every part times
 * {@link rebirthPriceMultiplier}. The steps below never move. `undefined` above the last step. The store, the server and the save reader all read the castle price here.
 *
 * @category Economy/Castle
 * @order 2
 * @formula
 * cost(L, r) = upgradeCosts[L - 1]                                    L < PRICE_CURVE.castleFromLevel
 * cost(L, r) = floor(min(upgradeCosts[L - 1][k] x m(r), RESOURCE_CAP))   per part k, otherwise
 * @see CASTLE_UPGRADE, rebirthPriceMultiplier
 */
export const castleUpgradeCost = (fromLevel: number, rebirths = 0): Partial<Resources> | undefined => {
	const row = CASTLE_UPGRADE.upgradeCosts[fromLevel - 1] as Partial<Resources> | undefined;
	if (!row) return undefined;
	const m = fromLevel >= PRICE_CURVE.castleFromLevel ? rebirthPriceMultiplier(rebirths) : 1;
	if (m === 1) return row;
	const out: Partial<Resources> = {};
	for (const [key, amount] of Object.entries(row)) out[key as keyof Resources] = Math.floor(Math.min((amount ?? 0) * m, RESOURCE_CAP));
	return out;
};

/** Cost of a bundle of resources (gold included) as a flat partial-resources object. */
export const tileCostAsResources = (cost: TileCost): Partial<Resources> => ({
	...cost.resources,
	gold: cost.gold,
});

export const canAffordBundle = (resources: Resources, cost: Partial<Resources>): boolean =>
	Object.entries(cost).every(([resource, amount]) => resources[resource as keyof Resources] >= (amount || 0));

/** Returns a copy of `resources` with `cost` subtracted (callers check affordability first). */
export const subtractBundle = (resources: Resources, cost: Partial<Resources>): Resources => {
	const next = { ...resources };
	Object.entries(cost).forEach(([resource, amount]) => {
		next[resource as keyof Resources] -= amount || 0;
	});
	return next;
};
