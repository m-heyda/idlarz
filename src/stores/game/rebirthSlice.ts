// rebirthSlice.ts
// Split out of gameStore.ts (IDL-14); the actions and their behaviour are unchanged.

import { EMBER_RETIRED, EMBER_UPGRADES, type EmberUpgradeId } from '@/config/rebirth';
import { PACKRAT_IDS } from '@/config/merchant';
import { withLand } from '@/lib/discovery';
import { INITIAL_CHARACTER_STATS } from '@/config/character';
import { ATTR_KEYS, attributeBudget } from '@/lib/offline/attrs';
import type { Paragon } from '@/lib/offline/paragon';
import { calculateCombatStats, calculateLevel, rebirthPoints, totalStatPoints } from '@/utils/game/character';
import { calculateResourceRates } from '@/utils/game/income';
import { emberLockedBy, emberTopLevel } from '@/utils/game/emberEffects';
import { rebirthStatus, emberUpgradeCost } from '@/utils/game/rebirth';
import { maxHp, maxMana } from '@/lib/combat';
import { gearIncome } from '@/lib/gearEconomy';
import { rebirthKit } from '@/lib/inventory';
import { placeKept } from '@/lib/rebirthKeep';
import type { ItemInstance, PrestigeState } from '@/types/game';
import { clickLimiter, createInitialData, type GameGet, type GameSet } from './base';
import type { ChestSync } from './chestSync';
import type { InventorySync } from './inventorySync';
import type { CharacterSync } from './characterSync';
import audioManager from '@/utils/audioManager';

/** Shop upgrades whose effect is part of the income formula */
const INCOME_UPGRADES: ReadonlySet<string> = new Set(['overseer', 'treasury', 'skinner', 'startgold', 'decree']);

export const createRebirthSlice = (set: GameSet, get: GameGet, inv: InventorySync, chests: ChestSync, character: CharacterSync) => ({
	resetGame: () => {
		clickLimiter.reset();
		inv.reset();
		character.resetCharacterSync();
		chests.resetOpens();
		set({ ...createInitialData(), isHydrated: true });
	},

	// Rebirth: restart with the Ember bonus. Keeps name, class, play time, all Embers and the character (XP, level, attributes).
	// `serverGain`: the Embers the server computed (POST /api/rebirth); the game never takes more than it works out itself
	// `kept`: the epic and legendary pieces the server carried over (`lib/rebirthKeep.ts`); they go into the new bag
	// `choice.keepAttrs`: the player kept their attribute points through it (only the extra points the rebirth gives are free); `choice.paragon`: the paragon record the server holds after a free paragon respec
	rebirth: (serverGain?: number, kept: readonly ItemInstance[] = [], choice: { keepAttrs?: boolean; paragon?: Paragon } = {}) => {
		const state = get();
		const status = rebirthStatus(state);
		if (!status.canRebirth) return false;
		const gain = serverGain === undefined ? status.gain : Math.min(status.gain, Math.max(0, Math.floor(serverGain)));
		if (gain < 1) return false;

		const prestige: PrestigeState = {
			...state.prestige,
			rebirths: state.prestige.rebirths + 1,
			legacyPoints: state.prestige.legacyPoints + gain,
			legacyEarned: state.prestige.legacyEarned + gain,
		};
		clickLimiter.reset();
		chests.resetOpens();
		character.resetCharacterSync(); // every point goes back (the server clears its allocation with the rebirth)
		const fresh = createInitialData(prestige);
		// settle the level first: XP bought a moment ago may not have been counted by a tick yet (its points are credited here)
		const settled = calculateLevel(state.resources.xp);
		// the other merchant bonuses start again; Pack Rat stays, so the starter bag is as big as the player bought it
		const merchantUpgrades: Record<string, number> = {};
		for (const id of PACKRAT_IDS) if (state.merchantUpgrades[id]) merchantUpgrades[id] = state.merchantUpgrades[id] as number;
		// respec: every attribute goes back to its start and all the points the level has earned are free to spend again; kept: the allocation stays and only what is above it is free
		const characterStats = choice.keepAttrs
			? {
					...state.characterStats,
					availablePoints: Math.max(
						0,
						attributeBudget(settled.level, prestige.rebirths) -
							ATTR_KEYS.reduce((sum, key) => sum + (state.characterStats[key] - INITIAL_CHARACTER_STATS[key]), 0),
					),
				}
			: { ...fresh.characterStats, availablePoints: totalStatPoints(settled.level) + rebirthPoints(prestige.rebirths) };
		Object.assign(characterStats, calculateCombatStats(characterStats));
		// the paragon points stay with the account (the server keeps them) unless the player took them back
		const paragonSpent = choice.paragon ? choice.paragon.spent : state.paragonSpent;
		// gear is wiped: the starter kit on, the starter bag, no pity (the server does the same to its inventory when the rebirth reaches it)
		const kit = rebirthKit(merchantUpgrades, prestige, 0, state.playerClass); // Deep Pockets is an Ember upgrade: it survives too
		set({
			...fresh,
			// the character is progression too: lifetime XP, the level it gives and the attributes (with the points still to spend) carry
			// over, because the level curve is paced over rebirths (level 80 around the 3rd, 100 around the 10th); the income follows the attributes
			resources: { ...fresh.resources, xp: state.resources.xp },
			level: settled,
			previousLevel: settled.level,
			characterStats,
			resourceRates: calculateResourceRates(
				fresh.tiles,
				characterStats,
				fresh.farmLevels,
				prestige,
				fresh.farmUpgrades,
				merchantUpgrades,
				gearIncome(kit.equipment, paragonSpent),
			),
			equipment: kit.equipment,
			bag: placeKept(kit.bag, kept),
			lootPity: kit.lootPity,
			gems: state.gems, // the premium currency survives a rebirth
			gemBuilders: state.gemBuilders, // so does the Gem shop's Additional builder
			gemCraft: state.gemCraft, // and its crafting items
			paragonSpent, // the paragon points are the account's too (the server keeps them across a rebirth, unless the player took them back)
			discovered: withLand(state.discovered, state.tiles), // the biomes met are the account's: one bought since the last save counts before the map is wiped
			idolLevels: state.idolLevels, // the Idols' levels are the account's: only the buildings go with the map, they are placed again for free
			autoSellUpTo: state.autoSellUpTo, // a setting, not gear
			merchantUpgrades,
			merchantStock: state.merchantStock, // the shelf and its rotation clock carry over: a rebirth is no free reshuffle
			merchantRefreshes: 0, // the Restock price starts from its base again, and so does the free window (the 30 s cooldown stays)
			merchantRefresh: { windowAt: 0, freeUsed: 0, lastAt: state.merchantRefresh.lastAt, paidAt: 0 },
			playerHp: maxHp(characterStats, kit.equipment),
			playerMp: maxMana(characterStats, kit.equipment, state.playerClass),
			playerName: state.playerName,
			playerClass: state.playerClass,
			playSeconds: state.playSeconds,
			isHydrated: true,
		});
		return true;
	},

	// Spend Embers on a permanent shop upgrade
	buyEmberUpgrade: (id: EmberUpgradeId) => {
		const state = get();
		const def = EMBER_UPGRADES[id];
		if (!def || EMBER_RETIRED.has(id)) return false; // the retired quest upgrades cannot be bought
		const level = state.prestige.upgrades[id] ?? 0;
		if (level >= emberTopLevel(id)) return false; // the maximum, or the end of the tail (Eternal Tithe, Overseer)
		if (emberLockedBy(state.prestige, id)) return false; // Masterwork waits for Clean Forge
		if (def.maxLevel === 1 && state.prestige.grants?.includes(id)) return false; // a one-time upgrade granted for free is already owned
		const cost = emberUpgradeCost(id, level);
		if (state.prestige.legacyPoints < cost) return false;
		// Deep Pockets: the new slots are in the bag at once (the server pads its bag the same way from the save's level)
		const grow = id === 'deeppockets' ? Array.from({ length: def.effectPerLevel }, () => null) : [];
		const prestige: PrestigeState = {
			...state.prestige,
			legacyPoints: state.prestige.legacyPoints - cost,
			upgrades: { ...state.prestige.upgrades, [id]: level + 1 },
		};
		set({
			prestige,
			...(grow.length ? { bag: [...state.bag, ...grow] } : {}),
			// the shop levels that change the income (Overseer, Royal Treasury, Master Skinner, Starting Treasury, Imperial Decree) show in the rates at once
			...(INCOME_UPGRADES.has(id)
				? {
						resourceRates: calculateResourceRates(
							state.tiles,
							state.characterStats,
							state.farmLevels,
							prestige,
							state.farmUpgrades,
							state.merchantUpgrades,
							gearIncome(state.equipment, state.paragonSpent),
						),
					}
				: {}),
		});
		audioManager.playSound('buysell');
		return true;
	},

	// The server kept less XP than the game held (see cloudSave/xpModel.ts): XP, the level it gives and the attribute points follow
	applyServerPrestige: (prestige: PrestigeState) => {
		const state = get();
		if (prestige.legacyEarned > state.prestige.legacyEarned || prestige.rebirths > state.prestige.rebirths) return; // only ever takes the lower numbers
		set({
			prestige,
			resourceRates: calculateResourceRates(
				state.tiles,
				state.characterStats,
				state.farmLevels,
				prestige,
				state.farmUpgrades,
				state.merchantUpgrades,
				gearIncome(state.equipment, state.paragonSpent),
			),
		});
	},
});
