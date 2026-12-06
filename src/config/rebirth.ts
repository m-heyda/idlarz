// Rebirth and the Ember shop.
// Part of the former gameConfig.ts (split in IDL-15); the values are unchanged.
import { Resources } from '@/types/game';

// Rebirth: restart with a permanent bonus paid in Embers. Available once the castle reaches `minCastleLevel`.
/**
 * Rebirth: restart with a permanent bonus paid in Embers. The rules live in `REBIRTH` and are checked by {@link rebirthStatus}, the one function the button, the dialog, the store and the server share.
 *
 * - **Requirements**: castle level >= 6 (`minCastleLevel`), economy tile count >= `400 + 50 x rebirths already done` (`minTiles`, `tilesPerRebirth`), no castle upgrade running, and at least 1 Ember of gain.
 * - **Embers gained**: see {@link emberGain}. **Income bonus**: see {@link emberIncomeBonus}.
 * - **What resets** (`rebirth` in `src/stores/game/rebirthSlice.ts`): map (new start ring), resources, castle, animals, buildings, chests, monsters and any open fight, click level, farm upgrades, all merchant upgrades except Pack Rat,
 *   the bag and worn gear (back to the starter kit; the Pack Rat bag size is kept) except the epic and legendary pieces the player chooses to keep (`keepSlots`: rebirth N keeps up to min(N, 15) of them, `keepMinRarity` is the lowest rarity that may be kept, they land in the new bag), loot pity, attributes (all points are handed back to spend again), HP and mana refilled.
 * - **What is kept**: name, class, play time, gems, all Embers and shop levels, lifetime XP and level, the auto-sell setting, the merchant's shelf with its rotation clock and the refresh count (a rebirth is no free reshuffle).
 * - The server runs the rebirth first (`POST /api/rebirth`): it checks the stored save, wipes the ledger's inventory to the starter kit and pays at most its own computed gain; the browser takes the lower number.
 * - Auto-battle unlocks after the first rebirth (`COMBAT.auto.minRebirths`).
 *
 * @category Progression/Rebirth
 * @order 1
 * @see rebirthStatus, emberGain
 */
export const REBIRTH = {
	minCastleLevel: 6,
	minTiles: 400, // the first rebirth also needs this much territory (300+ tiles come before castle level 6, so it has to be more than that)
	tilesPerRebirth: 50, // every rebirth done so far raises the territory the next one needs by this much (was 25: the medium-map decision, IDL-181)
	tileExponent: 0.65, // the tile term of the Embers is (tiles / 10) ^ tileExponent: more territory pays clearly more than the old square root (0.5)
	surplusPerTile: 0.03, // every tile above the requirement adds this to the tile term of the Embers (times the castle term)
	castleExponent: 1.3, // the castle term is (castle level - 5) ^ castleExponent: castle 10 pays about 1.6 x what a linear term did (IDL-183, decision IDL-132)
	gainScale: 3, // Embers = gainScale x (castle level - 5) ^ castleExponent x ((tiles / 10) ^ tileExponent + surplusPerTile x tiles over the requirement), rounded down
	/** Tiles the next rebirth needs, after `rebirths` of them */
	tilesNeeded: (rebirths: number) => REBIRTH.minTiles + REBIRTH.tilesPerRebirth * Math.max(0, rebirths),
	// income bonus = incomePerPoint x (Embers ever earned) ^ incomeExponent (spending points never lowers it). It was linear, +6 % per Ember,
	// which made the first rebirth worth about +130-200 % and every later one snowball. Now about +77 % after 22 Embers, +120 % after 47,
	// +160 % after 76, +264 % after 170 (a +20 % raise of the old curve; tests/economy/rebirth.test.ts pins it)
	incomePerPoint: 0.12,
	incomeExponent: 0.6,
	keepSlotsMax: 15, // the most pieces one rebirth can carry over (rebirth number N keeps min(N, this); see lib/rebirthKeep.ts)
	keepMinRarity: 'epic' as const, // the lowest rarity a piece must have to be carried over: epic, legendary (and unique) can be kept; it was legendary and up
	discountCapPercent: 45, // Charisma + Thrift together can never take more than this off a tile (Treasury Charter raises it, up to `discountMaxPercent`)
	/** The most any tile discount can reach, whatever raises the cap: 45 + 10 Treasury Charter levels x 3 = 75, with 5 points of room. Tiles stay a real cost late in a run (Charisma 25 + Thrift 20 + Bulk 8 + class 3 + gear 10 + Paragon 10 = 76 is the most the sources can add up to). */
	discountMaxPercent: 80,
	// Embers granted for a rebirth with this castle level and territory
	gain: (castleLevel: number, tiles: number, rebirths = 0) => {
		const surplus = Math.max(0, tiles - REBIRTH.tilesNeeded(rebirths));
		return Math.floor(
			REBIRTH.gainScale *
				Math.pow(Math.max(0, castleLevel - 5), REBIRTH.castleExponent) *
				(Math.pow(Math.max(0, tiles) / 10, REBIRTH.tileExponent) + REBIRTH.surplusPerTile * surplus),
		);
	},
};

/**
 * The rebirth price curve (IDL-277, approach A of the long-game design): new land ends at rebirth 6 (the Lava Fields), and after rebirth 5 every tile and every Castle Expansion step (castle levels 11 to 15) costs more with each rebirth,
 * calibrated with the `human-rebirth20` sim so a human run (rebirth to rebirth) stays about 4 to 6 days and then drifts slowly longer. It is config, never stored in a save: a save loads at any rebirth and reads the price from here.
 * Rebirths 0 to 5 pay exactly the old prices (the multiplier is 1). {@link rebirthPriceMultiplier} applies it; {@link calculateTileCost} and {@link castleUpgradeCost} read it.
 *
 * @category Progression/Rebirth
 * @order 2
 * @formula
 * m(r) = 1                                                                          for r <= from
 * m(r) = (1 + growth)^(min(r, driftFrom) - from) x (1 + drift)^max(0, r - driftFrom)   after that
 * Two phases: a steep ramp from rebirth 6 to `driftFrom` lifts a run from about a day back into the 4 to 6 day band, then a gentle step a rebirth keeps prices just ahead of the income, so the run drifts about +5 % longer each rebirth.
 * One exponent for all rebirths does not work: income grows far slower than any exponent that closes the gap, and the runs explode after rebirth 12 (measured: growth 0.3 for every rebirth takes the hardcore run from 1 day at rebirth 10 to 36 at rebirth 20).
 * @see rebirthPriceMultiplier, calculateTileCost, castleUpgradeCost
 */
export const PRICE_CURVE = {
	from: 5, // the last rebirth whose prices are the old ones: the five live biomes end here
	growth: 0.8, // every rebirth after `from` up to `driftFrom` multiplies the prices by 1 + growth (the ramp)
	drift: 0.02, // every rebirth after `driftFrom` multiplies them by 1 + drift: small, because the territory step (+50 tiles a rebirth on the polynomial tile price) already lengthens a price-bound run by about 8 % a rebirth
	driftFrom: 10,
	castleFromLevel: 10, // the castle steps from this level up (10 -> 11 to 14 -> 15, the Castle Expansion levels) follow the curve; the ones below never move
};

// The Ember shop: permanent upgrades bought with unspent Embers. The N+1-th level costs
// ceil(baseCost x costGrowth^N) points.
/**
 * The Ember shop: level N+1 costs `ceil(baseCost x costGrowth^N)` Embers ({@link emberUpgradeCost}). Shop levels are permanent: nothing refunds Embers on a rebirth.
 * The save is valid only if `unspent + spent = earned` and `rebirths = 0` implies `earned = 0` (checked in `src/lib/sanitizeSave.ts`).
 *
 * - **Permanent twins of the merchant's gold upgrades** (about 3 x the step, kept through every rebirth): Master Haggler, Fortune, Overseer, Master Skinner, Click Mastery, the seven battle upgrades and Eternal Tithe (+50% Embers per level, 5 levels).
 * - **Caps**: Treasury Charter (+3 points on the 45% tile-discount cap per level, 75% at level 10, never above 80%), Castle Expansion (castle level 10 to 15), Master Masonry (building level 5 to 10) and Idol Mastery (Idol level 5 up to 15, priced as an end-game goal). They read through `limitOf` (`castleMaxLevel`, `buildingMaxLevel`, `idolMaxLevel`).
 * - **Build time**: Master Builders (castle), Mason's Guild (buildings) and Shrine Keepers (Idols), each -5% per level; together with the Dwarf Statue the cut never passes 60%.
 * - **One-time purchases** (one level): Potion Reflex (auto-potion, was a free unlock after the first rebirth; players who already rebirthed keep it), Eternal Vigil (away income 100% and 72 h away time) and Imperial Decree (the castle bonus counts double).
 * - **Start of a run**: Starting Treasury (base gold per second at the start of every run: 1, 5, 10, 20, 35) and Provisions (a starting bundle per level).
 * - **Ascension** (end-game goals, first levels 400 to 5,000 Embers, about a million in all): Royal Treasury (income), Warlord (physical and magic damage), Golden Age (Luck), Merchant Prince (sell gold), Grand Artisan (crafted-gear Luck) and Deep Vein (hits per rock click), each adding into the bracket of its cheaper Ember twin; then Clean Forge and Masterwork, which take common and uncommon out of gear crafts (see {@link craftRaritiesOf}).
 * - **Retired** (`EMBER_RETIRED`): Quest Rarity and Quest Slots belonged to a quest system that was dropped (2026-12-01). Their ids shipped, so they stay in this table (saves are append-only), but the shop hides them, `buyEmberUpgrade` refuses them and `emberEffect` counts them as 0.
 * Thrift shares the tile-discount cap with Charisma and Bulk Discount; buildings take Thrift only.
 *
 * @category Progression/Ember shop
 * @order 1
 */
export const EMBER_UPGRADES = {
	thrift: {
		label: 'Thrift',
		maxLevel: 10,
		baseCost: 2,
		costGrowth: 1.4,
		effectPerLevel: 0.02, // -2% tile and building cost per level
	},
	charter: {
		label: 'Treasury Charter',
		maxLevel: 10,
		baseCost: 3,
		costGrowth: 1.4,
		effectPerLevel: 3, // +3 points on the tile-discount cap per level (base 45%, 75% at level 10; it was +5, 95%, which no combination of discount sources could ever reach), so Charisma, Thrift and Bulk Discount are never wasted
	},
	builders: {
		label: 'Master Builders',
		maxLevel: 10,
		baseCost: 3,
		costGrowth: 1.4,
		effectPerLevel: 0.05, // -5% castle build time per level
	},
	buildtime: {
		label: "Mason's Guild",
		maxLevel: 10,
		baseCost: 3,
		costGrowth: 1.4,
		effectPerLevel: 0.05, // -5% build time of Producers and Extractors per level
	},
	idoltime: {
		label: 'Shrine Keepers',
		maxLevel: 10,
		baseCost: 3,
		costGrowth: 1.4,
		effectPerLevel: 0.05, // -5% build time of Idols per level
	},
	mastery: {
		label: 'Click Mastery',
		maxLevel: 10,
		baseCost: 2,
		costGrowth: 1.4,
		effectPerLevel: 0.5, // +50% gold per click per level (merchant Click Power is the cheaper, weaker twin)
	},
	miningpower: {
		label: 'Mining Power',
		maxLevel: 1,
		baseCost: 50,
		costGrowth: 1,
		effectPerLevel: 1, // one-time: every click on a rock counts as 2 clicks (1 + this)
	},
	startgold: {
		label: 'Starting Treasury',
		maxLevel: 5,
		baseCost: 6,
		costGrowth: 1.9,
		effectPerLevel: 1, // the level picks a step: base gold per second at the start of every run, see `steps`
		steps: [0, 1, 5, 10, 20, 35] as readonly number[], // gold per second by level (index = level); it replaces the 0.1 base and every multiplier counts from there
	},
	provisions: {
		label: 'Provisions',
		maxLevel: 15,
		baseCost: 2,
		costGrowth: 1.4,
		effectPerLevel: 1, // levels of the starting bundle below
		bundle: { gold: 1500, wood: 400, stone: 400, food: 200, coal: 100 } as Partial<Resources>, // per level, given at the start of every run
	},
	nightwatch: {
		label: 'Night Watch',
		maxLevel: 10,
		baseCost: 2,
		costGrowth: 1.4,
		effectPerLevel: 1, // +1 hour of away time the kingdom works for you, per level (base: LIMITS.offlineCapHours)
	},
	steward: {
		label: 'Steward',
		maxLevel: 10,
		baseCost: 3,
		costGrowth: 1.4,
		effectPerLevel: 0.05, // +5% of the normal income while you are away, per level (base: LIMITS.offlineEfficiency)
	},
	vigil: {
		label: 'Eternal Vigil',
		maxLevel: 1,
		baseCost: 120,
		costGrowth: 1,
		effectPerLevel: 1, // one-time: away income 100% and the away time up to the hard limit (72 h)
	},
	deeppockets: {
		label: 'Deep Pockets',
		maxLevel: 5,
		baseCost: 30,
		costGrowth: 1.8, // 30 / 54 / 98 / 175 / 315 Embers
		effectPerLevel: 8, // +8 bag slots per level (base: LIMITS.bagSize), kept through every rebirth
	},
	haggler: {
		label: 'Master Haggler',
		maxLevel: 10,
		baseCost: 3,
		costGrowth: 1.4,
		effectPerLevel: 0.1, // +10% gold from everything you sell, per level (merchant Haggler: +3%)
	},
	fortune: {
		label: 'Fortune',
		maxLevel: 10,
		baseCost: 3,
		costGrowth: 1.4,
		effectPerLevel: 6, // +6 Luck per level (merchant Lucky Charm: +2)
	},
	artisan: {
		label: "Artisan's Eye",
		maxLevel: 10,
		baseCost: 4,
		costGrowth: 1.4,
		effectPerLevel: 3, // +3 Luck on crafted gear only (a better chance of the higher rarities), per level
	},
	overseer: {
		label: 'Overseer',
		maxLevel: 10,
		baseCost: 4,
		costGrowth: 1.4,
		effectPerLevel: 0.03, // +3% income from every resource but XP per level (merchant Foreman: +1%)
	},
	skinner: {
		label: 'Master Skinner',
		maxLevel: 10,
		baseCost: 3,
		costGrowth: 1.4,
		effectPerLevel: 0.15, // +15% meat and hide from the animals per level (merchant Skinner: +5%)
	},
	tithe: {
		label: 'Eternal Tithe',
		maxLevel: 5,
		baseCost: 5,
		costGrowth: 2, // 5 / 10 / 20 / 40 / 80 Embers
		effectPerLevel: 0.5, // +50% Embers from every rebirth per level (merchant Ancestral Tithe: +5%)
	},
	tempo: {
		label: 'Battle Tempo',
		maxLevel: 10,
		baseCost: 3,
		costGrowth: 1.4,
		effectPerLevel: 3, // +3% attack speed per level
	},
	precision: {
		label: 'Precision',
		maxLevel: 10,
		baseCost: 3,
		costGrowth: 1.4,
		effectPerLevel: 1.5, // +1.5 points of crit chance per level (COMBAT.crit.maxCritChance still caps it)
	},
	execution: {
		label: 'Execution',
		maxLevel: 10,
		baseCost: 3,
		costGrowth: 1.4,
		effectPerLevel: 1.5, // +1.5 points of super-crit chance per level (COMBAT.crit.maxSuperChance still caps it)
	},
	brawn: {
		label: 'Brawn',
		maxLevel: 10,
		baseCost: 3,
		costGrowth: 1.4,
		effectPerLevel: 4, // +4% damage with physical weapons per level
	},
	sorcery: {
		label: 'Sorcery',
		maxLevel: 10,
		baseCost: 3,
		costGrowth: 1.4,
		effectPerLevel: 4, // +4% damage with staves and wands per level
	},
	bloodthirst: {
		label: 'Bloodthirst',
		maxLevel: 10,
		baseCost: 3,
		costGrowth: 1.4,
		effectPerLevel: 0.75, // +0.75% life leech per level (STAT_RULES.lifeLeechCap still caps the total)
	},
	vigor: {
		label: 'Vigor',
		maxLevel: 10,
		baseCost: 3,
		costGrowth: 1.4,
		effectPerLevel: 0.5, // +0.5 HP regenerated per second per level
	},
	potion: {
		label: 'Potion Reflex',
		maxLevel: 1,
		baseCost: 15,
		costGrowth: 1,
		effectPerLevel: 1, // one-time: the hero drinks potions on their own in fights (auto-potion); saves with a rebirth already done have it
	},
	castlecap: {
		label: 'Castle Expansion',
		maxLevel: 5,
		baseCost: 60,
		costGrowth: 2.2, // 60 / 132 / 290 / 639 / 1405 Embers
		effectPerLevel: 1, // +1 castle level of cap per level (10 up to 15)
	},
	buildcap: {
		label: 'Master Masonry',
		maxLevel: 5,
		baseCost: 40,
		costGrowth: 2.2,
		effectPerLevel: 1, // +1 level of cap for Producers and Extractors per level (5 up to 10); the castle level still gates each level
	},
	idolcap: {
		label: 'Idol Mastery',
		maxLevel: 10,
		baseCost: 100,
		costGrowth: 2.5, // the end-game goal: 100 Embers for the first level, about 380,000 for the last
		effectPerLevel: 1, // +1 Idol level of cap per level (5 up to 15); the castle level gates each Idol level, and Castle Expansion (10 up to 15) reaches the top
	},
	decree: {
		label: 'Imperial Decree',
		maxLevel: 1,
		baseCost: 150,
		costGrowth: 1,
		effectPerLevel: 1, // one-time: the castle bonus counts double
	},
	extrabuilder: {
		label: 'Extra Builder',
		maxLevel: 1,
		baseCost: 40,
		costGrowth: 3,
		effectPerLevel: 1, // one-time: +1 builder (base 1 + the Gem shop's three Additional builder levels + this one = 5 at most)
	},
	buildslots: {
		label: 'Building Slots',
		maxLevel: 2,
		baseCost: 80,
		costGrowth: 3, // 80 / 240 Embers
		effectPerLevel: 1, // +1 copy of each Producer and Extractor per level (1 at the start; with the Gem shop's Building Slot 4 at most = `HARD_LIMITS.buildingCopies`)
	},
	craftslots: {
		label: 'Extra Craft Slot',
		maxLevel: 2,
		baseCost: 50,
		costGrowth: 4, // 50 / 200 Embers
		effectPerLevel: 1, // +1 crafting queue slot per level (base `LIMITS.craftQueueSlots` 3, so 5 at most = `HARD_LIMITS.craftQueueSlots`)
	},
	workbench: {
		label: 'Workbench',
		maxLevel: 4,
		baseCost: 20,
		costGrowth: 2, // 20 / 40 / 80 / 160 Embers
		effectPerLevel: 0.25, // +0.25 craft speed per level (base `LIMITS.craftSpeed` 1, 2 at most from here, up to `HARD_LIMITS.craftSpeed` with the Gem shop)
	},
	nightshift: {
		label: 'Night Shift',
		maxLevel: 3,
		baseCost: 15,
		costGrowth: 2.5, // 15 / 38 / 94 Embers
		effectPerLevel: 8, // +8 hours a crafting batch may run without a claim, per level (base 8)
	},
	thrifty: {
		label: 'Thrifty Hands',
		maxLevel: 5,
		baseCost: 10,
		costGrowth: 1.8, // 10 / 18 / 33 / 59 / 105 Embers
		effectPerLevel: 3, // -3% of the resources a craft takes, per level (15% at most; with the Gem shop's Bulk Discount at most `CRAFT_DISCOUNT_MAX`)
	},
	battlequeue: {
		label: 'Battle Queue',
		maxLevel: 5,
		baseCost: 15,
		costGrowth: 2, // 15 / 30 / 60 / 120 / 240 Embers
		effectPerLevel: 2, // +2 places in the battle queue per level: 12, 14, 16, 18, 20 (base `LIMITS.battleQueue` 10)
	},
	wildgrowth: {
		label: 'Wild Growth',
		maxLevel: 10,
		baseCost: 4,
		costGrowth: 1.4,
		effectPerLevel: 60, // -60 s of the time a monster needs to grow one level, per level (base `LIMITS.monsterGrowthIntervalSec` 900 s, 300 s at level 10): monsters reach their growth cap, and pay more, sooner
	},
	questrarity: {
		label: 'Quest Rarity',
		maxLevel: 10,
		baseCost: 5,
		costGrowth: 1.4,
		effectPerLevel: 2, // retired (no quests): kept only because the id shipped
	},
	questslots: {
		label: 'Quest Slots',
		maxLevel: 5,
		baseCost: 25,
		costGrowth: 2,
		effectPerLevel: 1, // retired (no quests): kept only because the id shipped
	},
	// Ascension: the end-game goals, about a million Embers in all. Each one adds into the bracket of its Ember twin above, so none multiplies on top.
	treasury: {
		label: 'Royal Treasury',
		maxLevel: 20,
		baseCost: 600,
		costGrowth: 1.3,
		effectPerLevel: 0.02, // +2% income from every resource but XP per level, added to the Foreman and the Overseer
	},
	warlord: {
		label: 'Warlord',
		maxLevel: 20,
		baseCost: 400,
		costGrowth: 1.3,
		effectPerLevel: 3, // +3% physical and magic damage per level, added to Brawn and Sorcery
	},
	goldenage: {
		label: 'Golden Age',
		maxLevel: 15,
		baseCost: 600,
		costGrowth: 1.35,
		effectPerLevel: 4, // +4 Luck per level, added to Fortune
	},
	merchantprince: {
		label: 'Merchant Prince',
		maxLevel: 10,
		baseCost: 800,
		costGrowth: 1.45,
		effectPerLevel: 0.05, // +5% gold from everything you sell per level, added to Master Haggler
	},
	grandartisan: {
		label: 'Grand Artisan',
		maxLevel: 10,
		baseCost: 800,
		costGrowth: 1.45,
		effectPerLevel: 3, // +3 Luck on crafted gear per level, added to Artisan's Eye
	},
	deepvein: {
		label: 'Deep Vein',
		maxLevel: 3,
		baseCost: 5000,
		costGrowth: 3,
		effectPerLevel: 1, // +1 hit per click on a rock per level, added to Mining Power
	},
	cleanforge: {
		label: 'Clean Forge',
		maxLevel: 5,
		baseCost: 1000,
		costGrowth: 1.6,
		effectPerLevel: 0.2, // -20% of the chance of a COMMON piece from a gear craft per level: never common at level 5
	},
	masterwork: {
		label: 'Masterwork',
		maxLevel: 5,
		baseCost: 5000,
		costGrowth: 1.7,
		effectPerLevel: 0.2, // -20% of the chance of an UNCOMMON piece per level, rare becomes possible: Hide, Iron and Steel craft rare only at level 5. Needs Clean Forge full (`EMBER_REQUIRES`)
	},
} as const;

/**
 * Shop upgrades that no longer exist but whose ids shipped (the two quest upgrades): hidden in the shop, refused by `buyEmberUpgrade`, and `emberEffect` counts them as 0. A save that holds a level of one still loads.
 * Never remove an id from `EMBER_UPGRADES` (`tests/fixtures/saves/released-ids.json` is append-only).
 */
export const EMBER_RETIRED: ReadonlySet<string> = new Set(['questrarity', 'questslots']);

/**
 * Endless tails (IDL-275): the headline upgrades keep selling levels past their maximum, so late Embers always have somewhere to go. A tail level costs the last finite price times `costGrowth` per tail level
 * and adds `stepFraction` of one finite step; the tail ends at `HARD_LIMITS.emberUpgradeLevel` (1,000 levels in all, far past anything the Embers can pay: the price passes a billion Embers about 20 tail levels in).
 * Only Eternal Tithe and Overseer have one. Monster growth gets its tail when its reward question closes.
 *
 * @category Progression/Ember shop
 * @order 3
 * @formula
 * cost(L) = ceil(baseCost x costGrowth^L)                                                  L < maxLevel
 * cost(L) = ceil(baseCost x costGrowth^(maxLevel - 1) x tail.costGrowth^(L - maxLevel + 1))   L >= maxLevel (the tail)
 * effect(L) = min(L, maxLevel) x effectPerLevel + max(0, L - maxLevel) x effectPerLevel x tail.stepFraction
 * @see emberUpgradeCost, emberEffectAt, emberTailLevels
 */
export const EMBER_TAILS: Readonly<Partial<Record<keyof typeof EMBER_UPGRADES, { costGrowth: number; stepFraction: number }>>> = {
	tithe: { costGrowth: 2.2, stepFraction: 0.25 }, // +12.5% Embers a tail level; 176, 388, 852 ... Embers
	overseer: { costGrowth: 2.2, stepFraction: 0.25 }, // +0.75% income a tail level; 182, 400, 880 ... Embers
};

/** An upgrade that can only be bought once another one is at its maximum: Masterwork needs Clean Forge (`emberLockedBy`). */
export const EMBER_REQUIRES: Readonly<Partial<Record<keyof typeof EMBER_UPGRADES, keyof typeof EMBER_UPGRADES>>> = { masterwork: 'cleanforge' };

/** The generation of the Ember shop. New accounts start at it; an account from before the rework has none until the shop migration moves it (refunds its Embers and grants what it had for free). */
export const SHOP_VERSION = 2;

export type EmberUpgradeId = keyof typeof EMBER_UPGRADES;

/** The upgrades the shop sells (everything but the retired ones) */
export type LiveEmberUpgradeId = Exclude<EmberUpgradeId, 'questrarity' | 'questslots'>;
