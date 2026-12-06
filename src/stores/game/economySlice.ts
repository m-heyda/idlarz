// economySlice.ts
// Split out of gameStore.ts (IDL-14); the actions and their behaviour are unchanged.

import { paragonBonuses } from '@/lib/offline/paragon';
import { CLICK_LADDER, clickGold, RESOURCE_CAP, XP_CAP } from '@/config/economy';
import { calculateTileCost, canAffordBundle, castleUpgradeCost, subtractBundle, tileCostAsResources } from '@/utils/game/costs';
import { calculateResourceRates } from '@/utils/game/income';
import { calculateXpGain } from '@/utils/game/character';
import { castleUpgradeDuration } from '@/utils/game/castle';
import { economyTiles } from '@/utils/game/tiles';
import { effectiveTileDiscount, emberEffect } from '@/utils/game/rebirth';
import { rollBiome } from '@/utils/biomeRules';
import { regionCells, regionQuote } from '@/lib/tileRegion';
import { builderBusy, builderCount } from '@/lib/buildings';
import { idolEconomy, xpPctAt } from '@/lib/idolEconomy';
import { buildTimeCutPct } from '@/lib/buildTimeCut';
import { withBiome } from '@/lib/discovery';
import { limitOf } from '@/lib/limits';
import { gearEconomy, gearIncome, xpGainPct } from '@/lib/gearEconomy';
import type { BiomeType, ClickInput, GameState, Resources } from '@/types/game';
import { MAX_OWNED_TILES, hasOwnedNeighbour, inRange, isOwnedAt, ownedCount, setTile } from '@/utils/world';
import { clickLimiter, findCastle, limitCtx, type GameGet, type GameSet } from './base';
import audioManager from '@/utils/audioManager';

/** The tile discount (percent) the price asks for now: Charisma, Embers, the merchant, the class, gear and Paragon. */
export const tileDiscountOf = (state: GameState): number =>
	effectiveTileDiscount(
		state.characterStats,
		state.prestige,
		state.merchantUpgrades,
		state.playerClass,
		state.equipment,
		paragonBonuses(state.paragonSpent).tileDiscount,
	);

export const createEconomySlice = (set: GameSet, get: GameGet) => {
	/** Charge, claim the tile, award XP. */
	const completePurchase = (x: number, y: number, biome: BiomeType): boolean => {
		const state = get();
		const owned = economyTiles(state.tiles, state.freeTiles);
		const cost = calculateTileCost(
			owned,
			effectiveTileDiscount(
				state.characterStats,
				state.prestige,
				state.merchantUpgrades,
				state.playerClass,
				state.equipment,
				paragonBonuses(state.paragonSpent).tileDiscount,
			),
			state.prestige.rebirths,
		);
		const bundle = tileCostAsResources(cost);
		if (!canAffordBundle(state.resources, bundle)) return false;

		const newTiles = setTile(state.tiles, x, y, { biome, isOwned: true });

		const newRates = calculateResourceRates(
			newTiles,
			state.characterStats,
			state.farmLevels,
			state.prestige,
			state.farmUpgrades,
			state.merchantUpgrades,
			gearIncome(state.equipment, state.paragonSpent),
		);

		const xpGain =
			calculateXpGain(owned + 1) *
			(1 +
				(xpGainPct(state.characterStats, state.equipment, state.playerClass) +
					xpPctAt(idolEconomy(state.tiles, state.idolLevels, state.paragonSpent), state.level.level)) /
					100);
		const resources = subtractBundle(state.resources, bundle);
		resources.xp = Math.min(resources.xp + xpGain, XP_CAP);

		set({
			tiles: newTiles,
			resources,
			resourceRates: newRates,
			discovered: withBiome(state.discovered, biome), // a first tile of a biome is a discovery (kept across rebirths)
		});
		return true;
	};

	return {
		buyTile: (x: number, y: number) => {
			const state = get();
			if (!Number.isInteger(x) || !Number.isInteger(y)) return false;
			if (!inRange(x, y) || isOwnedAt(state.tiles, x, y) || ownedCount(state.tiles) >= MAX_OWNED_TILES) return false;
			if (!hasOwnedNeighbour(state.tiles, x, y)) return false;

			const owned = economyTiles(state.tiles, state.freeTiles);
			const purchased = owned - 1;
			const cost = calculateTileCost(
				owned,
				effectiveTileDiscount(
					state.characterStats,
					state.prestige,
					state.merchantUpgrades,
					state.playerClass,
					state.equipment,
					paragonBonuses(state.paragonSpent).tileDiscount,
				),
				state.prestige.rebirths,
			);
			if (!canAffordBundle(state.resources, tileCostAsResources(cost))) return false;

			return completePurchase(x, y, rollBiome(state.tiles, x, y, purchased, Math.random, state.prestige.rebirths));
		},

		/**
		 * Buys a whole region in one click (0.9.11 bulk buying): the 3x3, 6x6 or 9x9 square that grows away from the owned land from the clicked tile ({@link regionCells}). It is all or nothing: the price is the sum of the sequential single prices
		 * ({@link regionQuote}, no bulk discount), and when the bundle cannot be paid nothing is bought. Tiles are placed one by one into a running map (each rolls its biome like a single purchase would, with the same rules), the XP of every tile is
		 * awarded, the income is recalculated once and one `set` writes the result. Returns how many tiles were bought (0 = refused).
		 *
		 * @category Economy/Tiles
		 * @order 6
		 */
		buyTileRegion: (x: number, y: number, size: number) => {
			const state = get();
			if (!Number.isInteger(x) || !Number.isInteger(y) || !(size >= 1)) return 0;
			const cells = regionCells(state.tiles, x, y, size);
			if (cells.length === 0) return 0;
			const owned = economyTiles(state.tiles, state.freeTiles);
			const { bundle } = regionQuote(owned, cells.length, tileDiscountOf(state), state.prestige.rebirths);
			if (!canAffordBundle(state.resources, bundle)) return 0;

			let world = state.tiles;
			let discovered = state.discovered;
			const xpMultiplier =
				1 +
				(xpGainPct(state.characterStats, state.equipment, state.playerClass) +
					xpPctAt(idolEconomy(state.tiles, state.idolLevels, state.paragonSpent), state.level.level)) /
					100;
			let xpGain = 0;
			cells.forEach((cell, i) => {
				const biome = rollBiome(world, cell.x, cell.y, owned + i - 1, Math.random, state.prestige.rebirths);
				world = setTile(world, cell.x, cell.y, { biome, isOwned: true });
				discovered = withBiome(discovered, biome);
				xpGain += calculateXpGain(owned + i + 1) * xpMultiplier;
			});
			const resources = subtractBundle(state.resources, bundle);
			resources.xp = Math.min(resources.xp + xpGain, XP_CAP);
			set({
				tiles: world,
				resources,
				resourceRates: calculateResourceRates(
					world,
					state.characterStats,
					state.farmLevels,
					state.prestige,
					state.farmUpgrades,
					state.merchantUpgrades,
					gearIncome(state.equipment, state.paragonSpent),
				),
				discovered,
			});
			return cells.length;
		},

		// Starts the (timed) castle upgrade: resources are paid now, the level changes when the timer ends
		upgradeCastle: () => {
			const state = get();
			if (state.castleUpgrade) return false;
			// the castle takes a builder like a building does: with every builder busy it waits
			if (builderBusy({ castleUpgrade: null, buildingUpgrades: state.buildingUpgrades, builders: builderCount(limitCtx(state)) })) return false;

			const castle = findCastle(state.tiles);
			if (!castle || !castle.tile.level) return false;
			if (castle.tile.level >= limitOf('castleMaxLevel', { prestige: state.prestige })) return false; // 10, up to 15 with the Castle Expansion
			// priced here, never from the tile: the Castle Expansion steps follow the rebirth price curve
			const cost = castleUpgradeCost(castle.tile.level, state.prestige.rebirths);
			if (!cost || !canAffordBundle(state.resources, cost)) return false;

			set({
				resources: subtractBundle(state.resources, cost),
				castleUpgrade: {
					toLevel: castle.tile.level + 1,
					remainingSec: castleUpgradeDuration(
						castle.tile.level,
						state.prestige,
						buildTimeCutPct(state.tiles, state.idolLevels, state.equipment, state.paragonSpent),
					),
				},
			});
			return true;
		},

		// Gold for a click on the map: gold/s x click power. Rate limited (see lib/clickLimiter).
		clickForGold: (input: ClickInput) => {
			if (!clickLimiter.take(input)) return 0;
			const state = get();
			const multiplier =
				(1 + emberEffect(state.prestige, 'mastery')) *
				(1 + gearEconomy(state.equipment).clickPct / 100) *
				(1 + idolEconomy(state.tiles, state.idolLevels, state.paragonSpent).clickGoldPct / 100);
			const gold = clickGold(state.resourceRates.total.gold, state.clickLevel, multiplier);
			if (!(gold > 0)) return 0;
			set({
				resources: { ...state.resources, gold: state.resources.gold + gold },
			});
			return gold;
		},

		buyClickUpgrade: () => {
			const state = get();
			const next = CLICK_LADDER[state.clickLevel + 1];
			if (!next || state.resources.gold < next.price) return false;
			set({
				resources: {
					...state.resources,
					gold: state.resources.gold - next.price,
				},
				clickLevel: state.clickLevel + 1,
			});
			audioManager.playSound('buysell');
			return true;
		},

		// Adds (or subtracts) resources. Rejects non-finite input and never lets a stockpile go negative.
		addResources: (resourceToAdd: Partial<Resources>) => {
			const state = get();
			const next = { ...state.resources };
			for (const [key, value] of Object.entries(resourceToAdd)) {
				if (!(key in next) || typeof value !== 'number' || !Number.isFinite(value)) return;
				const k = key as keyof Resources;
				const updated = next[k] + value;
				if (updated < 0) return;
				next[k] = Math.min(updated, RESOURCE_CAP);
			}
			set({ resources: next });
		},
	};
};
