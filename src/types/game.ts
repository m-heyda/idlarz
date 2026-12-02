import type { BIOMES } from '@/config/biomes';
import type { MONSTERS } from '@/config/combatConfig';
import type { StoredAmounts } from '@/catalog/resourceKeys';
import type { PlayerClassId } from '@/config/playerClasses';
import type { FarmUpgradeId } from '@/config/farm';
import type { EmberUpgradeId } from '@/config/rebirth';
import type { MerchantUpgradeId } from '@/config/merchant';
import type { PixelIconName } from '@/config/pixelIcons';
import type { ItemStats } from '@/catalog/stats';
import type { RosterSkillId } from '@/catalog/skillRoster';
import type { ConsumableEffect } from '@/catalog/buffs';
import type { GemCraft } from '@/config/gemShop';
import type { World } from '@/utils/world';
import type { ChestLoot } from '@/lib/chests';
import type { OfflineReport } from '@/lib/offline/apply';
import type { Cooldowns, FightPlan, FightView } from '@/lib/offline/fightTypes';
import type { ClaimResult, FightReply, SyncResult } from '@/lib/offline/types';

export type BiomeType = keyof typeof BIOMES;

/** One amount per stored resource; the keys come from the catalog (`stored: true` in catalog/resources.ts, see catalog/resourceKeys.ts) */
export type Resources = StoredAmounts;

export interface CharacterStats {
	strength: number;
	dexterity: number;
	intelligence: number;
	vitality: number;
	charisma: number;
	availablePoints: number;
	// Derived stats (never saved: rebuilt by calculateCombatStats from the five attributes)
	physicalAtk: number; // % more damage with physical weapons (0 at the start: bonuses count points above 5)
	magicAtk: number; // % more damage with magic weapons
	hp: number;
	mp: number; // mana before gear
	def: number; // armor the attributes add to the gear's
	luck: number;
	critChance: number;
	atkSpeedIncrease: number; // % attack speed
	xpGainMultiplier: number;
	tileCostDiscount: number;
}

export interface ResourceRates {
	base: Resources;
	modifiers: Resources;
	total: Resources;
}

export interface BiomeInfo {
	name: BiomeType;
	label: string;
	baseColor: string;
	resourceGeneration: Partial<Resources>;
	resourceIcons: string[];
	unique?: boolean;
	upgradeable?: boolean;
	description?: string;
}

export interface Tile {
	biome: BiomeType;
	isOwned: boolean;
	level?: number;
	upgradeCost?: Partial<Resources>;
	/**
	 * The catalog id of the building on the tile (`catalog/buildings.ts`, the per-biome system of R7, IDL-91). Set only while `BUILDINGS_FLAG` is on:
	 * with it off `sanitizeSave` strips the field from every loaded save. The map renderer (`utils/terrain.ts` pads) draws a pad under it.
	 */
	building?: string;
	/** The level of the building on the tile (1-5). Absent means level 1; only meaningful with `building` (see config/buildings.ts) */
	buildingLevel?: number;
	hasChest?: boolean;
}

export type EquipmentSlot =
	| 'head'
	| 'shoulder'
	| 'chest'
	| 'hands'
	| 'legs'
	| 'feet'
	| 'neck'
	| 'cape'
	| 'ring1'
	| 'ring2'
	| 'charm'
	| 'belt'
	| 'mainHand'
	| 'offHand';

export type EquipmentRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'unique';

export type ItemKind = 'weapon' | 'offhand' | 'armor' | 'accessory' | 'consumable';

export type WeaponType = 'sword' | 'dagger' | 'mace' | 'maul' | 'axe' | 'spear' | 'bow' | 'crossbow' | 'staff' | 'wand' | 'shield' | 'tome';

/** Static definition of an item; saves only ever store the `id`. Everything about an item lives here (see src/catalog). */
export interface ItemDef {
	id: string;
	name: string;
	kind: ItemKind;
	/** Gear slot; 'ring' fits ring1 or ring2. Consumables have none. */
	slot?: EquipmentSlot | 'ring';
	rarity: EquipmentRarity;
	/** Grade of the material family: 1 wooden / cloth, 2 steel, 3 obsidian, 4 reserve gear, 5 legendary (consumables: 0) */
	tier: number;
	weaponType?: WeaponType;
	/** Weapons only: attacks per second. Not a summed stat; the base for attack-speed combat (catalog `weaponDps`) */
	attackSpeed?: number;
	stats?: ItemStats;
	/**
	 * A legendary's perks (IDL-143): fixed numbers on the item, never rolled and never scaled by item level or rarity, in the stats the set bonuses use (`incomePct`, `xpPct`, `killRewardPct`, `offlineEff`, `clickPct`, `maxHpPct`,
	 * `damagePct` ...). They are summed into the item's stats, so the gear sum, the family caps, the server's summary and the tooltip all see them like any other stat. Only named items carry them.
	 */
	perks?: ItemStats;
	set?: string;
	/** A plain loot family (wood, cloth, steel): matches affixes and pools like a set does, but gives no set bonus */
	family?: string;
	description?: string;
	/** The longer story of a legendary (IDL-317), under the flavour line of its tooltip and in full in the Glossary; catalog only */
	lore?: string;
	/** What drinking it does (instant heals, a regen, timed buffs); see catalog/buffs.ts. Absent: it does nothing (trade goods). */
	effects?: ConsumableEffect[];
	stackMax?: number;
	/** A junk material (IDL-312): no use but the merchant; the Bag's Sell junk button sells every stack of them */
	junk?: true;
	sellValue: number;
	icon?: PixelIconName;
	/** Merchant price in gold; absent = not sold */
	shop?: number;

	// ---- loot generation (see src/lib/loot and @category Loot); gear only ----
	/** false takes the item out of every loot pool (and stops saves from holding it); default true */
	enabled?: boolean;
	/** true: only the Crafting tab makes it (the `equipment_craft` pool): no drop, no shelf, no other pool (grades G7 and G8, `CRAFT_ONLY_GRADES`) */
	craftOnly?: true;
	/** true: the item no longer drops, is not in any pool or the shop, but pieces already owned keep loading, equipping and selling (until its definition is deleted at the epoch reset, IDL-76) */
	retired?: boolean;
	/** `base`: a generic item that drops at any level inside its window with a rolled rarity. `named`: a fixed-identity item. */
	generation?: 'base' | 'named';
	/** Pool selectors: `weapon`, `sword`, `knight`... pools match items by these (or by explicit id) */
	tags?: string[];
	/** Item level window the item can be generated in; `stats` are authored at `minItemLevel` */
	minItemLevel?: number;
	maxItemLevel?: number;
	/** Bases: rarities this base may roll as */
	allowedRarities?: string[];
	/**
	 * Narrower than the window above, for a piece that existed before the grade ladder (IDL-243): the item levels and rarities it is
	 * GENERATED at. `minItemLevel`, `maxItemLevel` and `allowedRarities` stay what a piece already owned may be, so no save breaks.
	 */
	dropLevels?: readonly [number, number];
	dropRarities?: readonly string[];
	/** Named items: the rarity every instance has */
	fixedRarity?: string;
	/** Relative chance inside a pool, after the rarity is known */
	poolWeight?: number;
	/** Loot pool ids a named item or a consumable belongs to (bases are matched by tags instead) */
	pools?: string[];
}

/** One rolled affix on an item: which affix and how well it rolled (0-100 inside its value range). Values are derived. */
interface AffixRoll {
	id: string;
	roll: number;
}

/**
 * A dropped or owned piece of gear. Only the choices are stored; stats are derived from the catalog and the level curve
 * (`resolveItem`), so retuning the curve retunes existing items and a save can only describe items the generator could make.
 */
export interface ItemInstance {
	/** Id of the item definition (base or named) */
	base: string;
	/** Item level 1..100: its power, from the source that dropped it */
	level: number;
	/** Rarity id (a key of RARITIES) */
	rarity: string;
	/** Base-stat quality roll 0-100; 50 is the authored value */
	quality: number;
	affixes: AffixRoll[];
	/** Made by the player in the Crafting window (IDL-241): only the server sets it; the tooltip says so. Absent on drops, the shelf and gifts. */
	crafted?: true;
	/** The player marked this piece as junk (IDL-312): the Sell junk button sells it. Optional and additive; only the server sets it (the `markJunk` inventory op). */
	junk?: true;
}

/** Equipped gear by slot: instances (rolled rarity, level, quality, affixes) */
export type Equipment = Partial<Record<EquipmentSlot, ItemInstance>>;

/** A bag slot holds one piece of gear (an instance) or a stack of a consumable */
export type BagSlot = { item: ItemInstance } | { id: string; qty: number } | null;

/** One thing a kill, chest or shop hands over: a piece of gear, or some of a consumable */
export type Drop = { kind: 'gear'; item: ItemInstance } | { kind: 'consumable'; id: string; qty: number };

/** The ids of `MONSTERS` (config/combatConfig.ts): a new monster is a new entry there, nothing else lists them */
export type MonsterType = keyof typeof MONSTERS;

export interface Monster {
	id: number;
	type: MonsterType;
	/** Its level now: `spawnLevel` plus the growth its age has earned (capped by the growth limit) */
	level: number;
	/** The level it appeared at */
	spawnLevel: number;
	/** Fewer growth levels than the limit, when the server capped the monster for a weak player (left out: the full limit) */
	growCap?: number;
	x: number;
	y: number;
	ageSec: number;
	/** For a signed-in player: the number of the server's ticket for this monster (a kill is paid against it) */
	ticket?: number;
	/** A lucky monster (decided by the server): golden, bigger reward */
	lucky?: boolean;
	/** Map lab only: id of a work-in-progress roster monster (catalog/monsters.ts) drawn in place of `type`'s art. Never saved or sent. */
	art?: string;
}

interface KillSummary {
	gold: number;
	xp: number;
	/** Pelts the kill paid (a share of the farm's hide income); absent in a notice from before hide came from kills */
	hide?: number;
	items: Drop[];
	/** Gold paid for drops that did not fit into the bag */
	convertedGold: number;
	/** Gear the auto-sell filter sold on the spot: how many pieces and for how much gold */
	autoSold: { count: number; gold: number };
	/** A lucky monster: the gold, XP and gear were multiplied */
	lucky?: boolean;
}

/** What the server says about a won fight, as the victory notice shows it (the bag has already taken the drops) */
export interface CombatNotice {
	id: number;
	kind: 'won' | 'defeated' | 'timeout';
	type: MonsterType;
	level: number;
	summary: KillSummary | null;
	/** A boss's parting words after a defeat or a timeout */
	taunt: string | null;
}

/** The browser's copy of the server's combat picture (read-only: the server runs every fight, see src/lib/offline/fight.ts). */
export interface CombatClientState {
	/** The fight that is open (null: resting, or nothing to fight) */
	fight: FightView | null;
	autoBattle: boolean;
	autoUse: boolean;
	/** Seconds left on each cooldown (counted down locally between answers) */
	cd: Cooldowns;
	maxHp: number;
	maxMp: number;
	/** Seconds until the soonest monster that beat the player is tried again (0: none is waiting out) */
	retrySec: number;
	/** Auto-battle is idle because no waiting monster looks winnable (a click on one fights it anyway) */
	autoNote: 'no_winnable' | null;
	/** Server clock of the picture shown (an older answer than this is ignored) */
	at: number;
	/** The last combat event applied: null until the server has said where its log stands */
	eventNo: number | null;
	/** The win or defeat the player has not read yet */
	notice: CombatNotice | null;
	/** A monster was just clicked and the server has not opened the fight yet: the window is already up, loading (transient) */
	pending: { type: MonsterType; level: number } | null;
	/** The monsters waiting for their turn, first to fight first (@category Combat), and how many the queue holds */
	queue: { n: number; type: MonsterType; level: number; lucky?: boolean; winPct?: number }[];
	queueMax: number;
	/** No fight is open and the hero rests before the queue's next monster (it starts by itself), and for how many seconds more at the server's answer */
	resting: boolean;
	restSec: number;
	/** When that rest is over by this browser's clock (epoch ms), for the countdown; null when no rest is going on */
	restEndsAt: number | null;
	/** The open fight run to its end by the server, and when this browser got it (epoch ms): HP is drawn from it between answers (null: poll for the fight) */
	plan: { startedAt: number; data: FightPlan } | null;
	/** Seconds after `at` the server asked to be polled again */
	pollSec: number;
	/** The potion buffs running at `at` (the server's list: family, stat, percent, second it ends) */
	buffs: import('@/lib/buffs').ActiveBuff[];
}

export interface TileProps {
	biome: BiomeType;
	isOwned: boolean;
	x: number;
	y: number;
	level?: number;
	building?: string;
	/** For a tile that is not explored yet: whether the next tile is affordable (the map works that out once for all of them) */
	canAfford?: boolean;
}

export type MerchantTab = 'resources' | 'goods' | 'upgrades' | 'gambling';

/** The merchant's shuffling shelf: gear offers rolled at `at` (play seconds); the price is derived from the item, never saved */
export interface MerchantStock {
	at: number;
	offers: ItemInstance[];
}

/**
 * When the current 12 h window of free refreshes began, how many of them are used, and when the last refresh of any kind was (play seconds).
 * `paidAt` is when the 24 h run of rising paid prices began (play seconds; optional, an older save has none: it counts as 0).
 */
export interface MerchantRefresh {
	windowAt: number;
	freeUsed: number;
	lastAt: number;
	paidAt?: number;
}

export interface MerchantTabInfo {
	id: MerchantTab;
	label: string;
	emoji: string;
	description: string;
}

// Farm
export interface Animal {
	id: string;
	name: string;
	description: string;
	baseCost: number;
	costScaling: number;
	baseProduction: number; // meat/s per animal; every purchase adds one more animal
	product: { resource: FarmProduct; perSec: number }; // a farm product trickling out of every animal
}

type FarmProduct = 'eggs' | 'milk' | 'hide' | 'wool';

// One physical click, as seen by the click limiter. `eventId` is shared by every handler of the same DOM event.
export interface ClickInput {
	eventId: number;
	now: number; // ms, monotonic
	trusted: boolean;
}

// Castle upgrades are timed builds; the clock is advanced by the tick loop (not by Date.now)
export interface CastleUpgradeState {
	toLevel: number;
	remainingSec: number;
}

/** A building level being built on tile (x, y): like the castle's timer it is counted by the tick loop, and the castle and the buildings share one builder (config/buildings.ts) */
export interface BuildingUpgradeState {
	x: number;
	y: number;
	toLevel: number;
	remainingSec: number;
	/** The catalog id of the building the job belongs to (the server binds a finished upgrade to it and reads an Idol's longer timers from it). For a first Idol build (`toLevel` 1) the tile stays empty until the timer ends. Absent on jobs from older saves. */
	building?: string;
}

// What buying the next tile costs
export interface TileCost {
	gold: number;
	resources: Partial<Resources>;
}

// Rebirth / Embers (kept across rebirths)
export interface PrestigeState {
	rebirths: number;
	legacyPoints: number; // unspent
	legacyEarned: number; // ever earned; drives the income bonus. earned = unspent + cost of all shop levels
	upgrades: Partial<Record<EmberUpgradeId, number>>;
	/** The shop generation the account was moved to (absent on an account from before the reworked shop; new accounts start at the current one). Old accounts keep Potion Reflex for free, see `autoUseUnlocked` */
	shopVersion?: number;
	/** One-time shop upgrades given for free (a player who already had them before the shop was reworked); they count as owned and cost nothing */
	grants?: EmberUpgradeId[];
}

/**
 * State. The persisted keys are `PERSISTED_KEYS` ({@link PERSISTED_KEYS}), the one list. Fields added later are optional in old saves and get defaults; a save without equipment + bag gets the starter kit.
 *
 * Not saved: `monsters` and the open fight (`combat`) are the server's picture and arrive with each `/api/spawn` answer. Rebuilt on load: `resourceRates`, derived combat stats, castle upgrade cost, every window/dialog flag, `isHydrated`.
 * The stores: `gameStore.ts` (every action: buyTile, tick, upgradeCastle, clickForGold, startFight, rebirth, buyEmberUpgrade, merchant actions ...), `uiStore.ts` (transient UI flags), `viewStore.ts` (where the map is on the screen),
 * `settingsStore.ts` (sound, volume, ambient-life preferences; `localStorage` `idlarz-settings`, not game state), `rewardPendingStore.ts` (the chest being opened).
 *
 * @category Architecture/State
 * @order 2
 * @see PERSISTED_KEYS
 */
export interface GameState {
	previousLevel: number;
	tiles: World; // the explored map: sparse, unbounded (see src/utils/world.ts)
	resources: Resources;
	resourceRates: ResourceRates;
	level: {
		level: number;
		progress: number;
	};
	playerName: string;
	playerClass: PlayerClassId;
	characterStats: CharacterStats;
	equipment: Equipment;
	bag: BagSlot[];
	playerHp: number;
	/** Mana: spent by skills, refills over time (persisted; clamped to the max on load) */
	playerMp: number;
	/** The monsters the server has put on the map (a mirror of its tickets, see lib/offline/reconcile) */
	monsters: Monster[];
	/** The server's picture of the player's fights (transient: asked again on every load) */
	combat: CombatClientState;
	farmLevels: Record<string, number>; // animals owned per kind
	farmUpgrades: Record<string, number>; // level per FARM_UPGRADES id
	merchantUpgrades: Record<string, number>; // level per MERCHANT_UPGRADES id
	merchantStock: MerchantStock | null; // the goods on offer (null until the first shelf is rolled)
	merchantRefreshes: number; // paid shelf refreshes ever bought (kept over a rebirth): each one costs more (see MERCHANT_GOODS.refresh)
	merchantRefresh: MerchantRefresh; // the free-refresh window and the cooldown, in play seconds
	isHydrated: boolean;
	freeTiles: number; // owned tiles that cost nothing (castle + the four starting tiles); see economyTiles()
	prestige: PrestigeState;
	clickLevel: number; // Index into CLICK_LADDER (gold per click = gold/s x power)
	castleUpgrade: CastleUpgradeState | null;
	/** The building levels being built, one per busy builder (empty with none, and always empty while `BUILDINGS_FLAG` is off); the castle's upgrade takes a builder too. See `builderCount` (lib/builders.ts). */
	buildingUpgrades: BuildingUpgradeState[];
	/** Builders the Gem shop's "Builder #2" gave this account (0 or 1; transient: the server's ledger is the record, the gem store sets it from its answers) */
	gemBuilders: number;
	/** What the Gem shop's crafting items give this account (transient like `gemBuilders`: the ledger's record, set by the gem store) */
	gemCraft: GemCraft;
	/** The level of each Idol the account has reached, by biome (kept across rebirths; the server's ledger holds the trusted copy, `legacy.idols`). A standing Idol works at the lower of this and its tile's level; placing a learned Idol again is free at this level. */
	idolLevels: Record<string, number>;
	/** The biomes the account has met (ids, in catalog order): the account's, kept across rebirths while the map resets; the server settles it on every save (`settleDiscovered`). Optional in a save: an older one has none. */
	discovered: string[];
	/** The paragon points in each upgrade: the server's record (ledger `paragon`), never part of the save. Empty until the server has answered. */
	paragonSpent: Partial<Record<import('@/config/paragon').ParagonId, number>>;
	playSeconds: number; // accumulated game time (tick deltas); kept for save plausibility checks
	activeChests: number;
	/** Gems: the premium currency (starts at STARTING_GEMS, survives a rebirth). Separate from the Embers of `prestige`. */
	gems: number;
	/** Bad-luck protection counters of the loot tables, by `profile:table` (see catalog/lootConfig `pity`) */
	lootPity: Record<string, number>;
	/** Gear of this rarity or lower is sold the moment it drops (a rarity id); null = keep everything */
	autoSellUpTo: string | null;
	/** The version of the inventory (bag, gear, pity, auto-sell) this browser holds, as the server numbers it; null until the server has said (transient, never saved) */
	invVer: number | null;
	lastChestLoot: (ChestLoot & { gems?: number; junk?: Drop[] }) | null; // transient: the last chest's contents, shown by the toast (never saved)

	// Methods
	setAutoSell: (rarity: string | null) => void;
	buyTile: (x: number, y: number) => boolean;
	/** Bulk buying: the size x size region from the clicked tile, all or nothing; returns how many tiles were bought (0 = refused) */
	buyTileRegion: (x: number, y: number, size: number) => number;
	buyClickUpgrade: () => boolean;
	buyResource: (resource: keyof Resources, amount: number) => boolean;
	clickForGold: (input: ClickInput) => number;
	resetGame: () => void;
	/** `choice`: what the player chose on the rebirth screen (the server's answer): keep the attribute points, and the paragon record when the points were taken back */
	rebirth: (
		serverGain?: number,
		kept?: readonly ItemInstance[],
		choice?: { keepAttrs?: boolean; paragon?: import('@/lib/offline/paragon').Paragon },
	) => boolean;
	buyEmberUpgrade: (id: EmberUpgradeId) => boolean;
	upgradeCastle: () => boolean;
	/** The building system (flag-gated, config/buildings.ts): build, start the next level of, or move the building of the given tile */
	buildBuilding: (x: number, y: number, id: string) => boolean;
	upgradeBuilding: (x: number, y: number) => boolean;
	purchaseAnimal: (animalId: string, count?: number | 'max') => number; // animals bought
	buyFarmUpgrade: (id: FarmUpgradeId) => boolean;
	buyMerchantUpgrade: (id: MerchantUpgradeId) => boolean;
	sellItem: (bagIndex: number, qty?: number) => number; // sells `qty` (default 1) of the stack; returns the gold paid (0 = nothing sold)
	discardItem: (bagIndex: number, qty?: number) => boolean; // throws away `qty` (default 1) of the stack for nothing; refused during a fight
	/** Sells the gear up to a rarity (Quick sell); with no argument it sells what the junk rule names (the Bag's Sell junk button: nothing until the rule exists) */
	/** Marks a bag piece as junk, or takes the mark off (the right-click menu); refused in a fight */
	markJunk: (bagIndex: number, junk: boolean) => boolean;
	sellJunk: (maxRarity?: string) => { gold: number; count: number };
	buyItem: (id: string, qty?: number) => boolean;
	buyOffer: (index: number) => boolean;
	refreshMerchantStock: () => boolean;
	tick: (deltaTime: number) => void;
	/** Applies what the server paid for an absence (income, castle progress, monster growth) and puts its chests and monsters on the map. Null when there was nothing to apply. */
	applyOfflineClaim: (result: ClaimResult) => OfflineReport | null;
	/** Brings the map in line with the server's tickets and takes its gem balance; returns what was placed */
	applyServerTickets: (sync: SyncResult) => { chests: number; monsters: number; strongestLevel: number };
	sellResources: (resource: keyof Resources, amount: number) => boolean;
	addStatPoint: (stat: keyof CharacterStats) => boolean;
	setPlayerClass: (playerClass: PlayerClassId) => void;
	/** Gives a brand-new game (no play time, default name) the account's name and hero; any played game is left alone. */
	applyProfileToFreshGame: (name: string, playerClass: PlayerClassId) => boolean;
	addResources: (resourceToAdd: Partial<Resources>) => void;
	collectChest: (x: number, y: number) => boolean;
	/** Hotkeys and switches: each is a request to the server, whose answer changes what is shown */
	requestPotion: (id: string) => boolean;
	requestSkill: (id: RosterSkillId) => boolean;
	/** A click on a monster of the map: asks the server to start the fight against it (false when nothing was asked: no such monster, or a fight is open) */
	startFight: (id: number) => boolean;
	/** Takes a queued monster out of the line */
	unqueueMonster: (n: number) => void;
	setAutoBattle: (on: boolean) => void;
	/** Leaves the open fight (no reward, no penalty, the monster stays) and switches auto-battle off, which would start the next fight at once */
	flee: () => void;
	setAutoUse: (on: boolean) => void;
	/** The server kept less XP than the game held (it could not be earned): take it, the level follows and attribute points the new level has not earned go back to be spent again */
	applyServerXp: (xp: number) => void;
	/** Takes the server's attribute allocation (the points are the ledger's, see `lib/offline/attrs.ts`) */
	applyServerAttrs: (attrs: import('@/lib/offline/attrs').Attrs) => void;
	/** Reads the server's attribute allocation and takes it (when the game starts) */
	syncServerAttrs: () => Promise<void>;
	/** Takes the server's paragon record (the points are the ledger's, see `lib/offline/paragon.ts`) */
	applyServerParagon: (paragon: import('@/lib/offline/paragon').Paragon) => void;
	/** Reads the server's paragon record and takes it (when the game starts) */
	syncServerParagon: () => Promise<void>;
	/** Puts `n` free paragon points into an upgrade (a preview at once, then the server is asked); returns how many were taken */
	spendParagon: (id: import('@/config/paragon').ParagonId, n?: number) => number;
	/** The server kept fewer Embers or rebirths than the save held (a rebirth could not have paid them): the game takes its numbers */
	applyServerPrestige: (prestige: PrestigeState) => void;
	applyFightReply: (reply: FightReply) => void;
	clearCombatNotice: () => void;
	equipItem: (bagIndex: number, slot?: 'ring1' | 'ring2') => boolean;
	unequipItem: (slot: EquipmentSlot) => boolean;
	moveBagItem: (from: number, to: number) => boolean;
	organizeBag: () => boolean;
	applyServerInventory: (inv: import('@/lib/offline/types').Inventory | undefined) => void;
	drinkBagItem: (bagIndex: number) => boolean;
	/** Opens the monster chest in a bag slot (IDL-163): the server rolls and pays it; false when the slot holds no chest */
	openChest: (bagIndex: number) => boolean;
}
