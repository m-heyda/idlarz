import { isRecord } from '@/lib/isRecord';
import { PLAYER_CLASSES, DEFAULT_PLAYER_CLASS, type PlayerClassId } from '@/config/playerClasses';
import { isLiveBiome } from '@/config/biomeStage';
import { ANIMALS, FARM_UPGRADES, type FarmUpgradeId } from '@/config/farm';
import { BIOMES } from '@/config/biomes';
import { BUILDINGS_FLAG } from '@/config/buildings';
import { buildingDef, fitsBiome } from '@/catalog/buildings';
import { IDOLS } from '@/catalog/idols';
import { idolEconomy } from '@/lib/idolEconomy';
import { readDiscovered } from '@/lib/discovery';
import { HARD_LIMITS } from '@/config/limits';
import { buildingLevelCap, copiesAllowed, buildingUpgradeDuration, levelOfTile, savedUpgradeCapOf } from '@/lib/buildings';
import { CASTLE_X, CASTLE_Y } from '@/config/castle';
import { GEMS_CAP, STARTING_GEMS, CLICK_LADDER, INITIAL_RESOURCES, RESOURCE_CAP, XP_CAP } from '@/config/economy';
import { DEFAULT_PLAYER_NAME, INITIAL_CHARACTER_STATS } from '@/config/character';
import { MERCHANT_GOODS, MERCHANT_UPGRADES, type MerchantUpgradeId } from '@/config/merchant';
import { EMBER_UPGRADES, type EmberUpgradeId } from '@/config/rebirth';
import { EQUIPMENT_LAYOUT, ITEM_CATALOG, LOOT_PROFILES, RARITIES } from '@/catalog';
import { STARTER_EQUIPMENT } from '@/config/itemCatalog';
import { instanceProblem } from '@/lib/itemInstance';
import { maxHp, maxMana } from '@/lib/combat';
import { mergeJunk, starterBag } from '@/lib/inventory';
import { limitOf } from '@/lib/limits';
import { calculateCombatStats, calculateLevel, rebirthPoints, totalStatPoints, calculateXpGain } from '@/utils/game/character';
import { refundOldShop } from '@/lib/emberShopMigration';
import { castleUpgradeDuration } from '@/utils/game/castle';
import { castleUpgradeCost } from '@/utils/game/costs';
import { EMPTY_PRESTIGE, emberSpent } from '@/utils/game/rebirth';
import { emberTopLevel } from '@/utils/game/emberEffects';
import { STARTER_FREE_TILES } from '@/utils/game/tiles';
import { RING } from '@/utils/biomeRules';
import { EMPTY_WORLD, MAX_OWNED_TILES, inRange, keyX, keyY, setTiles, tileKey, type Placed } from '@/utils/world';
import type {
	BagSlot,
	BuildingUpgradeState,
	CastleUpgradeState,
	CharacterStats,
	Equipment,
	EquipmentSlot,
	GameState,
	ItemInstance,
	MerchantRefresh,
	MerchantStock,
	PrestigeState,
	Resources,
	Tile,
} from '@/types/game';

/** The most one bag stack may hold in a save: a junk stack is unlimited in practice (`JUNK_STACK`, a trillion), so the cap sits just above it; every stack is still cut to its item's own `stackMax` */
const MAX_STACK_QTY = 1e12;

/**
 * The part of the game state that is saved. Rates, window flags and the like are recomputed on load.
 *
 * **How to extend the save safely.**
 *
 * - **New persisted field**: add it to `PERSISTED_KEYS`, make `sanitizeSave` accept it as *optional with a default* (old saves simply lack it) and validate it. No version bump. Add the field to a test that round-trips it (`tests/saves/saveStorage.test.ts`).
 * - **Renamed, moved or reinterpreted field**: bump `SAVE_SCHEMA` in `src/lib/saveFormat.ts` and add the pure upgrade step for the old version to `SAVE_UPGRADES` (`src/lib/saveUpgrade.ts`, worked example there), with a frozen fixture of the old shape in `tests/fixtures/saves/`.
 *   Never remove content (an item, a building, a biome, a monster): retire it with a flag and keep the id, `tests/saves/appendOnly.test.ts` fails otherwise. A save from a *newer* schema than the running game is refused with a clear message.
 * - **New action that moves resources**: validate inputs (type, range, finiteness, ownership), check affordability against the full cost bundle, and add a test in `tests/economy/economy.test.ts`.
 * - **Anything that decides a reward or a fight** belongs on the server side (`src/lib/offline/`), seeded by the sealed random source, not in the store.
 * - **Balance changes**: run `npm run docs:gen` and `npm test` (the click limiter, arbitrage and fight-balance tests guard the main exploits).
 *
 * The list below is the one list of persisted state: `tiles`, `resources`, `level`, `playerName`, `characterStats`, `farmLevels`, `merchantUpgrades`, `prestige`, `equipment`, `bag`, ... Everything not listed is rebuilt on load
 * (`resourceRates`, derived combat stats, every window flag) or belongs to the server (`monsters`, the open fight).
 *
 * @category Saves & Server/The save
 * @order 4
 */
export const PERSISTED_KEYS = [
	'tiles',
	'resources',
	'level',
	'previousLevel',
	'playerName',
	'playerClass',
	'characterStats',
	'farmLevels',
	'farmUpgrades',
	'merchantUpgrades',
	'clickLevel',
	'castleUpgrade',
	'prestige',
	'freeTiles',
	'playSeconds',
	'activeChests',
	'gems',
	'equipment',
	'bag',
	'playerHp',
	'playerMp',
	'lootPity',
	'autoSellUpTo',
	'merchantStock',
	'merchantRefreshes',
	'merchantRefresh',
] as const;

/** The saved slice of the game. `buildingUpgrades` is outside {@link PERSISTED_KEYS} on purpose: it exists only while BUILDINGS_FLAG is on, so a flag-off save is byte-identical to one from before the building system. */
export type PersistedGame = Pick<GameState, (typeof PERSISTED_KEYS)[number]> & {
	buildingUpgrades?: GameState['buildingUpgrades'];
	idolLevels?: GameState['idolLevels'];
	/** The biomes the account has met (absent until one was bought; written only when not empty, so an older save stays byte-identical) */
	discovered?: GameState['discovered'];
	/** The paragon points the server holds (never part of a save: the pipeline sets it from the ledger before the numbers are derived) */
	paragonSpent?: GameState['paragonSpent'];
};

export const pickPersisted = (state: GameState): PersistedGame => {
	const out: Record<string, unknown> = {};
	PERSISTED_KEYS.forEach((key) => {
		out[key] = state[key];
	});
	if (BUILDINGS_FLAG.enabled) {
		out.buildingUpgrades = state.buildingUpgrades;
		out.idolLevels = state.idolLevels;
	}
	if (state.discovered?.length) out.discovered = state.discovered;
	return out as unknown as PersistedGame;
};

export type SanitizeResult = { ok: true; state: PersistedGame } | { ok: false; reason: string };

const fail = (reason: string): SanitizeResult => ({ ok: false, reason });

/** A saved piece of gear, rebuilt field by field (nothing else survives), or the reason it is not valid. */
export const readInstance = (value: unknown): ItemInstance | string => {
	if (!isRecord(value)) return 'not an item';
	for (const key of Object.keys(value)) if (!INSTANCE_KEYS.has(key)) return 'unknown field';
	if (typeof value.base !== 'string' || typeof value.rarity !== 'string' || !Array.isArray(value.affixes)) return 'malformed';
	const affixes: ItemInstance['affixes'] = [];
	for (const a of value.affixes) {
		if (!isRecord(a)) return 'malformed affix';
		for (const key of Object.keys(a)) if (!AFFIX_KEYS.has(key)) return 'unknown affix field';
		if (typeof a.id !== 'string' || typeof a.roll !== 'number') return 'malformed affix';
		affixes.push({ id: a.id, roll: a.roll });
	}
	if (value.crafted !== undefined && value.crafted !== true) return 'malformed crafted marker';
	if (value.junk !== undefined && value.junk !== true) return 'malformed junk marker';
	const item: ItemInstance = {
		base: value.base,
		level: value.level as number,
		rarity: value.rarity,
		quality: value.quality as number,
		affixes,
		...(value.crafted ? { crafted: true } : {}),
		...(value.junk ? { junk: true } : {}),
	};
	return instanceProblem(item) ?? item;
};

const num = (v: unknown, min = 0, max = RESOURCE_CAP): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null);

const int = (v: unknown, min: number, max: number): number | null => {
	const n = num(v, min, max);
	return n !== null && Number.isInteger(n) ? n : null;
};

export const BASE_STAT_KEYS = ['strength', 'dexterity', 'intelligence', 'vitality', 'charisma'] as const;
const RESOURCE_KEYS = Object.keys(INITIAL_RESOURCES) as (keyof Resources)[];
/** The only stored resources a save must hold: every other one (added after launch, or added later still) is read as 0 when a save lacks it. */
const REQUIRED_RESOURCES = new Set<keyof Resources>(['gold', 'xp']);
export const MAX_ANIMALS = 5000;
const GEAR_SLOTS = new Set<string>([...EQUIPMENT_LAYOUT.left, ...EQUIPMENT_LAYOUT.right, ...EQUIPMENT_LAYOUT.bottom]);

/** Whether `item` may be worn in `slot`: a slot this version has, and a piece made for it (a ring goes in either ring slot). Shared by the save reader and the ledger reader. */
export const fitsSlot = (slot: string, item: ItemInstance): boolean => {
	if (!GEAR_SLOTS.has(slot)) return false;
	const def = ITEM_CATALOG[item.base];
	return !!def && (def.slot === slot || (def.slot === 'ring' && (slot === 'ring1' || slot === 'ring2')));
};
const STACK_KEYS = new Set(['id', 'qty']);
const GEAR_ENTRY_KEYS = new Set(['item']);
const INSTANCE_KEYS = new Set(['base', 'level', 'rarity', 'quality', 'affixes', 'crafted', 'junk']);
const AFFIX_KEYS = new Set(['id', 'roll']);
/** Longest pity counter a save may hold: far past any cap, so only a forged value exceeds it */
const MAX_PITY = 100000;

/** A biome a real save may hold: in the catalog and live (the dev-only biomes of config/biomeStage.ts exist only in the map lab). */
const hasBiome = (name: unknown): name is string => typeof name === 'string' && Object.prototype.hasOwnProperty.call(BIOMES, name) && isLiveBiome(name);

interface RawLand {
	x: number;
	y: number;
	t: Record<string, unknown>;
}

/**
 * The owned tiles of a raw save, as `{ x, y, t }` with `t` in the tile shape (`biome`, `isOwned`, `level`, `building`,
 * `hasChest`) from the list of owned tiles (`land`) that the save format writes. Returns an error text instead when the layout is wrong.
 */
const readLand = (raw: Record<string, unknown>): RawLand[] | string => {
	const out: RawLand[] = [];
	if (!Array.isArray(raw.land)) return 'map';
	if (raw.land.length > MAX_OWNED_TILES) return 'too many tiles';
	for (const entry of raw.land) {
		if (!isRecord(entry)) return 'land entry shape';
		// keys this version does not know are ignored (a field a later release added): only the known ones are read
		// `building` and `bl` are accepted and dropped unless the building system is on (BUILDINGS_FLAG): saves from before the old building system was removed (IDL-259), or written with the flag on, still load, minus their buildings
		const { x, y, biome, level, chest, building, bl } = entry;
		if (typeof x !== 'number' || typeof y !== 'number' || !inRange(x, y)) return 'land entry position';
		if (!hasBiome(biome)) return 'tile biome';
		const t: Record<string, unknown> = { biome, isOwned: true };
		if (level !== undefined) t.level = level;
		if (chest !== undefined) t.hasChest = chest;
		if (BUILDINGS_FLAG.enabled && building !== undefined) {
			t.building = building;
			if (bl !== undefined) t.buildingLevel = bl;
		}
		out.push({ x, y, t });
	}
	return out;
};

/**
 * Validates and normalises a loaded/imported save. Anything that cannot be produced by playing the game
 * (impossible grid, negative/huge/non-numeric values, more stat points than the level allows, XP that does not
 * pay for the owned tiles ...) is rejected; derived values (rates, level, combat stats, castle
 * cost) are recomputed instead of trusted. Returns the cleaned persisted slice.
 *
 * Validation of any loaded or imported save, **tolerant of change, strict about damage**. It refuses what no version of the game could have produced: a map that is not a map (bad land, a second castle, unconnected tiles, an unknown biome letter),
 * values below 0 or above `RESOURCE_CAP` (1e63), non-numbers, a missing gold or XP, a castle upgrade to the wrong level, a prestige shop that costs more than every Ember ever earned, a bag that is not a list or is beyond the ceiling.
 * What a later release can change it degrades instead of refusing: an id it does not know (an upgrade, an animal, a loot table, a stray key) is dropped; a level or count above a lowered maximum is cut to it; a resource the save lacks is 0; HP and mana above the maximum are cut;
 * stat points are credited when the level pays more and a free respec when it pays fewer; XP below what the tiles paid for is lifted; the Ember balance is recomputed as earned minus spent; a piece of gear or a stack that is no longer valid leaves an empty slot (`instanceProblem` in `src/lib/itemInstance.ts`). Gear stats are derived, never read from the save.
 *
 * @category Saves & Server/The save
 * @order 3
 */
export const sanitizeSave = (raw: unknown): SanitizeResult => {
	if (!isRecord(raw)) return fail('not an object');

	// ---- map ----------------------------------------------------------------------------------
	const land = readLand(raw);
	if (typeof land === 'string') return fail(land);

	const placed: Placed[] = [];
	const at = new Set<number>();
	let castleTile: Tile | null = null;
	let owned = 0;
	let chests = 0;
	const buildingCopies = new Map<string, number>(); // how many of each building type stand (a Producer or an Extractor up to HARD_LIMITS.buildingCopies, an Idol one)
	for (const { x, y, t } of land) {
		const key = tileKey(x, y);
		if (at.has(key)) return fail('two tiles share a position');
		at.add(key);

		const isCenter = x === CASTLE_X && y === CASTLE_Y;
		if ((t.biome === 'castle') !== isCenter) return fail('castle position');
		if (t.biome === 'empty') return fail('owned empty tile');
		owned++;

		const tile: Tile = { biome: t.biome as Tile['biome'], isOwned: true };
		if (t.biome === 'castle') {
			// up to the hard ceiling here; the cap this save is entitled to (Castle Expansion) is checked once the Embers are read below
			const level = int(t.level, 1, HARD_LIMITS.castleMaxLevel);
			if (level === null) return fail('castle level');
			tile.level = level;
			if (level < HARD_LIMITS.castleMaxLevel) {
				tile.upgradeCost = { ...castleUpgradeCost(level) }; // priced again for the rebirth count once the prestige block is read (below)
			}
			castleTile = tile;
		} else if (t.level !== undefined) {
			return fail('level on a tile that is not the castle');
		}
		if (t.hasChest !== undefined) {
			if (t.hasChest !== true || t.biome === 'castle') return fail('chest');
			tile.hasChest = true;
			chests++;
		}
		if (t.building !== undefined) {
			// only present while the building system is on (readLand). A building that cannot be valid here is DROPPED, never a reason to refuse the save, so an old save (the removed
			// building types, even ones that share a name with a new type) or one edited by hand always loads: unknown type, wrong biome, a second of its type, a chest on the tile, a bad level
			const def = typeof t.building === 'string' ? buildingDef(t.building) : undefined;
			const bl = t.buildingLevel === undefined ? 1 : int(t.buildingLevel, 1, def?.kind === 'idol' ? HARD_LIMITS.idolMaxLevel : HARD_LIMITS.buildingMaxLevel);
			if (
				def &&
				fitsBiome(def, String(t.biome)) &&
				!tile.hasChest &&
				(buildingCopies.get(def.id) ?? 0) < copiesAllowed(def, HARD_LIMITS.buildingCopies) &&
				bl !== null
			) {
				buildingCopies.set(def.id, (buildingCopies.get(def.id) ?? 0) + 1);
				tile.building = def.id;
				if (bl > 1) tile.buildingLevel = bl;
			}
		}
		placed.push({ x, y, tile });
	}
	if (!castleTile) return fail('castle not owned');
	// No fixed chest cap: the spawn limit (src/lib/spawnLimits.ts) is a share of the map, and every chest already
	// stands on its own owned tile, so a save can never hold more chests than land.

	// Every owned tile must be reachable from the castle through owned neighbours
	const castleKey = tileKey(CASTLE_X, CASTLE_Y);
	const reached = new Set<number>([castleKey]);
	const stack = [castleKey];
	while (stack.length) {
		const k = stack.pop() as number;
		const cx = keyX(k);
		const cy = keyY(k);
		for (const [nx, ny] of [
			[cx - 1, cy],
			[cx + 1, cy],
			[cx, cy - 1],
			[cx, cy + 1],
		]) {
			if (!inRange(nx, ny)) continue;
			const nk = tileKey(nx, ny);
			if (at.has(nk) && !reached.has(nk)) {
				reached.add(nk);
				stack.push(nk);
			}
		}
	}
	if (reached.size !== owned) return fail('disconnected territory');
	const tiles = setTiles(EMPTY_WORLD, placed);

	// Tiles that cost nothing: just the castle (1), or the castle + its four neighbours (a new game)
	const freeTiles = raw.freeTiles === undefined ? 1 : int(raw.freeTiles, 1, STARTER_FREE_TILES);
	if (freeTiles === null || (freeTiles !== 1 && freeTiles !== STARTER_FREE_TILES)) {
		return fail('free tiles');
	}
	const startTiles = freeTiles === STARTER_FREE_TILES ? RING : [];
	if (!startTiles.every(([dx, dy]) => at.has(tileKey(CASTLE_X + dx, CASTLE_Y + dy)))) {
		return fail('starting ring not owned');
	}
	const purchasedOwned = owned - freeTiles + 1; // as the economy counts (castle + purchases)

	const castleLevel = castleTile.level ?? 1;

	// ---- resources, XP and level ----------------------------------------------------------------
	if (!isRecord(raw.resources)) return fail('resources');
	const resources = { ...INITIAL_RESOURCES };
	for (const key of RESOURCE_KEYS) {
		// a resource added after the save was written (farm products, extractors, anything later) is missing from it and starts at 0: only gold and XP must be there
		const v = raw.resources[key] === undefined && !REQUIRED_RESOURCES.has(key) ? 0 : num(raw.resources[key]);
		if (v === null) return fail(`resource ${key}`);
		resources[key] = v;
	}
	let minXp = 0;
	for (let k = 2; k <= purchasedOwned; k++) minXp += calculateXpGain(k);
	// XP below what the owned tiles paid for (a save that dropped XP, or an XP formula raised later) is lifted to that floor, never a reason to refuse the save
	const xpFloor = Math.min(minXp, XP_CAP);
	if (resources.xp < xpFloor * 0.999) resources.xp = xpFloor;
	const level = calculateLevel(resources.xp);

	// ---- character ---------------------------------------------------------------------------
	if (!isRecord(raw.characterStats)) return fail('character stats');
	const base: Record<(typeof BASE_STAT_KEYS)[number], number> = {
		strength: 0,
		dexterity: 0,
		intelligence: 0,
		vitality: 0,
		charisma: 0,
	};
	let allocated = 0;
	for (const key of BASE_STAT_KEYS) {
		const v = int(raw.characterStats[key], INITIAL_CHARACTER_STATS[key], 100000);
		if (v === null) return fail(`stat ${key}`);
		base[key] = v;
		allocated += v;
	}
	let available = int(raw.characterStats.availablePoints, 0, 100000);
	if (available === null) return fail('available points');
	// the pool is what the level earned plus 20 per rebirth (IDL-100); the rebirth count is read here before the prestige block validates it (a bad value fails there)
	const savedRebirths = int(isRecord(raw.prestige) ? (raw.prestige.rebirths ?? 0) : 0, 0, 10000) ?? 0;
	const expectedTotal = BASE_STAT_KEYS.length * INITIAL_CHARACTER_STATS.strength + totalStatPoints(level.level) + rebirthPoints(savedRebirths);
	const total = allocated + available;
	if (total > expectedTotal) {
		// more points than the level pays for (a hand edit, or fewer points per level after a rebalance): a free respec, every point unspent, never a refused save
		for (const key of BASE_STAT_KEYS) base[key] = INITIAL_CHARACTER_STATS[key];
		available = totalStatPoints(level.level) + rebirthPoints(savedRebirths);
	} else {
		// fewer than the level pays for (points per level were raised, or the save is a moment behind a level-up): the difference is credited
		available += expectedTotal - total;
	}
	const characterStats: CharacterStats = { ...INITIAL_CHARACTER_STATS, ...base, availablePoints: available };
	Object.assign(characterStats, calculateCombatStats(characterStats));

	// ---- merchant bonuses (optional: an older save has none). Parsed first because Pack Rat sets the bag size ----------
	const merchantUpgrades: Record<string, number> = {};
	if (raw.merchantUpgrades !== undefined) {
		if (!isRecord(raw.merchantUpgrades)) return fail('merchant upgrades');
		for (const [id, lvl] of Object.entries(raw.merchantUpgrades)) {
			if (!Object.prototype.hasOwnProperty.call(MERCHANT_UPGRADES, id)) continue; // an upgrade this version does not know (retired, or from a later release): dropped
			const v = int(lvl, 0, 1e6);
			if (v === null) return fail('merchant upgrade level');
			const level = Math.min(v, MERCHANT_UPGRADES[id as MerchantUpgradeId].maxLevel); // a level above a lowered maximum is cut to it
			if (level > 0) merchantUpgrades[id] = level;
		}
	}
	// The bag is sized below, once the Embers (Deep Pockets) are read: a saved bag may be smaller than that (padded) but never beyond the ceiling
	const maxBagSize = limitOf('bagSize', { hardCap: true });

	// ---- gear, bag, HP, monsters (all optional: a save from before combat gets the starter kit) ------------------
	let equipment: Equipment;
	let bag: BagSlot[];
	if (raw.equipment === undefined && raw.bag === undefined) {
		equipment = { ...STARTER_EQUIPMENT };
		bag = starterBag();
	} else {
		if (raw.equipment === undefined || raw.bag === undefined) return fail('equipment and bag belong together');
		if (!isRecord(raw.equipment)) return fail('equipment');
		equipment = {};
		for (const [slot, value] of Object.entries(raw.equipment)) {
			// a slot this version does not have, or a piece that is no longer valid here (an id it does not know, a level or affix the rules changed): that piece is dropped, never a reason to refuse the save
			const item = readInstance(value);
			if (typeof item === 'string' || !fitsSlot(slot, item)) continue;
			equipment[slot as EquipmentSlot] = item;
		}
		if (!Array.isArray(raw.bag) || raw.bag.length < 1 || raw.bag.length > maxBagSize) return fail('bag size');
		bag = [];
		for (const entry of raw.bag) {
			if (entry === null) {
				bag.push(null);
				continue;
			}
			if (!isRecord(entry)) return fail('bag entry');
			if ('item' in entry) {
				for (const key of Object.keys(entry)) if (!GEAR_ENTRY_KEYS.has(key)) return fail('bag entry key');
				const item = readInstance(entry.item);
				bag.push(typeof item === 'string' ? null : { item }); // a piece that is no longer valid leaves an empty slot, the rest of the bag stays
				continue;
			}
			for (const key of Object.keys(entry)) if (!STACK_KEYS.has(key)) return fail('bag entry key');
			const def = typeof entry.id === 'string' ? ITEM_CATALOG[entry.id] : undefined;
			const qty = int(entry.qty, 1, MAX_STACK_QTY);
			if (!def || def.kind !== 'consumable' || qty === null) {
				bag.push(null); // an id this version does not know (or a broken count): an empty slot
				continue;
			}
			bag.push({ id: def.id, qty: Math.min(qty, def.stackMax ?? 1) }); // a stack above a lowered stack size is cut to it
		}
		bag = mergeJunk(bag); // junk that an older version split over several slots is one stack now
	}

	// Loot bookkeeping (optional: a save from before it has no pity and keeps everything)
	const lootPity: Record<string, number> = {};
	if (raw.lootPity !== undefined) {
		if (!isRecord(raw.lootPity)) return fail('loot pity');
		const known = new Set(Object.values(LOOT_PROFILES).flatMap((p) => p.bonusTables.filter((t) => t.pity).map((t) => `${p.id}:${t.id}`)));
		for (const [key, count] of Object.entries(raw.lootPity)) {
			if (!known.has(key)) continue; // a loot table this version does not know: dropped
			const v = int(count, 0, MAX_PITY);
			if (v === null) return fail('loot pity count');
			if (v > 0) lootPity[key] = v;
		}
	}
	// the biomes the account has met (optional: a save from before it has none; unknown or repeated ids are dropped, the server settles the rest)
	const discovered = readDiscovered(raw.discovered);
	let autoSellUpTo: string | null = null;
	if (raw.autoSellUpTo !== undefined && raw.autoSellUpTo !== null) {
		if (typeof raw.autoSellUpTo !== 'string' || !Object.prototype.hasOwnProperty.call(RARITIES, raw.autoSellUpTo)) return fail('auto-sell rarity');
		autoSellUpTo = raw.autoSellUpTo;
	}

	// the most HP the save may hold includes the largest War Memorial the map shows (the tile's level, whatever the record says: the server's ledger bounds the real bonus)
	const maxPlayerHp = Math.round(maxHp(characterStats, equipment) * (1 + (BUILDINGS_FLAG.enabled ? idolEconomy(tiles).hpArmorPct : 0) / 100));
	let playerHp = maxPlayerHp;
	if (raw.playerHp !== undefined) {
		const v = num(raw.playerHp, 0);
		if (v === null) return fail('player hp');
		playerHp = Math.min(v, maxPlayerHp); // above the maximum (a lowered maximum, or gear no longer worn): cut to it
	}
	// Mana (optional: a save from before it was added starts full)
	const maxPlayerMp = maxMana(characterStats, equipment, raw.playerClass);
	let playerMp = maxPlayerMp;
	if (raw.playerMp !== undefined) {
		const v = num(raw.playerMp, 0);
		if (v === null) return fail('player mana');
		playerMp = Math.min(v, maxPlayerMp);
	}

	// ---- farm, click power, castle timer, misc -------------------------------------------------------
	if (!isRecord(raw.farmLevels)) return fail('farm');
	const farmLevels: Record<string, number> = {};
	for (const [key, lvl] of Object.entries(raw.farmLevels)) {
		const id = key === 'deer' ? 'sheep' : key; // the deer became the sheep (same price and meat); a save that has both keeps the sheep
		if (key === 'deer' && 'sheep' in raw.farmLevels) continue;
		if (!ANIMALS.some((a) => a.id === id)) continue; // an animal this version does not know: dropped
		const v = int(lvl, 0, 1e9);
		if (v === null) return fail('animal count');
		if (v > 0) farmLevels[id] = Math.min(v, MAX_ANIMALS);
	}

	// farm upgrades arrived later than the farm: an older save simply has none
	const farmUpgrades: Record<string, number> = {};
	if (raw.farmUpgrades !== undefined) {
		if (!isRecord(raw.farmUpgrades)) return fail('farm upgrades');
		for (const [id, lvl] of Object.entries(raw.farmUpgrades)) {
			if (!Object.prototype.hasOwnProperty.call(FARM_UPGRADES, id)) continue;
			const v = int(lvl, 0, 1e6);
			if (v === null) return fail('farm upgrade level');
			const level = Math.min(v, FARM_UPGRADES[id as FarmUpgradeId].maxLevel);
			if (level > 0) farmUpgrades[id] = level;
		}
	}

	const clickRaw = int(raw.clickLevel, 0, 1e6);
	if (clickRaw === null) return fail('click level');
	const clickLevel = Math.min(clickRaw, CLICK_LADDER.length - 1);

	let castleUpgrade: CastleUpgradeState | null = null;
	if (raw.castleUpgrade !== null && raw.castleUpgrade !== undefined) {
		if (!isRecord(raw.castleUpgrade)) return fail('castle upgrade');
		const toLevel = int(raw.castleUpgrade.toLevel, 2, HARD_LIMITS.castleMaxLevel);
		if (toLevel === null || toLevel !== castleLevel + 1) return fail('castle upgrade level');
		const remaining = num(raw.castleUpgrade.remainingSec, 0, 1e9);
		if (remaining === null) return fail('castle upgrade time');
		castleUpgrade = { toLevel, remainingSec: Math.min(remaining, castleUpgradeDuration(castleLevel)) }; // a timer longer than a shortened duration is cut to it
	}

	// ---- Building system (only read while BUILDINGS_FLAG is on; absent means none) --------------------------
	const buildingUpgrades: BuildingUpgradeState[] = [];
	const idolLevels: Record<string, number> = {};
	if (BUILDINGS_FLAG.enabled) {
		// a level the castle does not allow (the gate `min(building cap, castle level)`) is dropped with its building, like any other building that cannot be valid. The building cap the Embers
		// give is not known yet (the Embers are read below): the ceiling is used here and the real cap is enforced after them
		const cap = buildingLevelCap(castleLevel, HARD_LIMITS.buildingMaxLevel);
		// an Idol is exempt: its level is the account's and it is placed again at that level whatever the castle level is (the server's ledger bounds it)
		for (const { tile } of placed)
			if (tile.building && buildingDef(tile.building)?.kind !== 'idol' && levelOfTile(tile) > cap) {
				delete tile.building;
				delete tile.buildingLevel;
			}
		// the running upgrades must each belong to a building one level below them (a first Idol build to an empty tile of its biome), with a timer that fits; anything else is dropped (the server derives and judges the timers anyway).
		// A save from before several builders holds one `buildingUpgrade`: it is read as a list of one. The castle's upgrade takes a builder too, and no more timers are kept than the hard limit of builders.
		const rawJobs: unknown[] = Array.isArray(raw.buildingUpgrades) ? raw.buildingUpgrades : isRecord(raw.buildingUpgrade) ? [raw.buildingUpgrade] : [];
		const room = HARD_LIMITS.builders - (castleUpgrade ? 1 : 0);
		for (const b of rawJobs) {
			if (!isRecord(b) || buildingUpgrades.length >= room) continue;
			const bx = int(b.x, -16000, 16000);
			const by = int(b.y, -16000, 16000);
			const toLevel = int(b.toLevel, 1, HARD_LIMITS.idolMaxLevel);
			if (bx === null || by === null || toLevel === null) continue;
			if (buildingUpgrades.some((u) => u.x === bx && u.y === by)) continue;
			const at = placed.find((p) => p.x === bx && p.y === by);
			if (!at) continue;
			if (toLevel === 1) {
				// the first build of an Idol: the tile is empty and of its biome, the same Idol is not standing or being built elsewhere
				const id = typeof b.building === 'string' ? b.building : '';
				const idol = buildingDef(id);
				const remaining = num(b.remainingSec, 0, buildingUpgradeDuration(0, undefined, 0, 'idol'));
				const standing = placed.some((p) => p.tile.building === id) || buildingUpgrades.some((u) => u.building === id);
				if (idol?.kind === 'idol' && remaining !== null && !at.tile.building && at.tile.biome === idol.biome && !standing) {
					buildingUpgrades.push({ x: bx, y: by, toLevel, remainingSec: remaining, building: id });
				}
				continue;
			}
			const def = buildingDef(at.tile.building);
			const remaining = num(b.remainingSec, 0, buildingUpgradeDuration(toLevel - 1, undefined, 0, def?.kind === 'idol' ? 'idol' : 'building'));
			if (
				remaining !== null &&
				def &&
				levelOfTile(at.tile) === toLevel - 1 &&
				toLevel <= savedUpgradeCapOf(def, castleLevel, HARD_LIMITS.idolMaxLevel, HARD_LIMITS.buildingMaxLevel)
			) {
				buildingUpgrades.push({ x: bx, y: by, toLevel, remainingSec: remaining, building: at.tile.building });
			}
		}
		// the levels the account remembers for its Idols: known biomes, whole levels up to the hard limit; a standing Idol is never above what is remembered (a tile that says more raises the record, the server's ledger bounds it)
		if (isRecord(raw.idolLevels)) {
			for (const idol of IDOLS) {
				const v = int(raw.idolLevels[idol.biome], 1, HARD_LIMITS.idolMaxLevel);
				if (v !== null) idolLevels[idol.biome] = v;
			}
		}
		for (const { tile } of placed) {
			const def = buildingDef(tile.building);
			if (def?.kind === 'idol') idolLevels[def.biome] = Math.max(idolLevels[def.biome] ?? 0, levelOfTile(tile));
		}
	}

	// ---- Rebirth / Embers (optional so saves from before it existed stay valid) -----------------------------
	let prestige: PrestigeState = { ...EMPTY_PRESTIGE, upgrades: {} };
	if (raw.prestige !== undefined) {
		if (!isRecord(raw.prestige)) return fail('prestige');
		const rebirths = int(raw.prestige.rebirths, 0, 10000);
		const legacyPoints = int(raw.prestige.legacyPoints, 0, 1_000_000_000);
		const legacyEarned = int(raw.prestige.legacyEarned, 0, 1_000_000_000);
		if (rebirths === null || legacyPoints === null || legacyEarned === null) return fail('prestige numbers');
		const upgrades: PrestigeState['upgrades'] = {};
		if (!isRecord(raw.prestige.upgrades)) return fail('prestige upgrades');
		for (const [id, lvl] of Object.entries(raw.prestige.upgrades)) {
			if (!Object.prototype.hasOwnProperty.call(EMBER_UPGRADES, id)) continue; // an upgrade this version does not know: dropped, its Embers come back below
			const v = int(lvl, 0, 1e6);
			if (v === null) return fail('ember upgrade level');
			const level = Math.min(v, emberTopLevel(id as EmberUpgradeId)); // the maximum, or the end of the tail (Eternal Tithe, Overseer: up to HARD_LIMITS.emberUpgradeLevel)
			if (level > 0) upgrades[id as EmberUpgradeId] = level;
		}
		// Points are conserved: everything earned is either still unspent or paid for shop levels. The unspent balance absorbs a difference that is not a forgery (an upgrade that was dropped
		// or cut, a price that changed): it is recomputed as earned minus spent. Only a shop that costs MORE than all the Embers ever earned is refused.
		if ((rebirths === 0) !== (legacyEarned === 0)) return fail('rebirths and embers disagree');
		if (legacyEarned < rebirths) return fail('too few embers for the rebirths');
		// the shop generation and the free grants ride along
		const shopVersion = raw.prestige.shopVersion === undefined ? undefined : int(raw.prestige.shopVersion, 0, 1000);
		if (shopVersion === null) return fail('shop version');
		const grants: EmberUpgradeId[] = [];
		if (Array.isArray(raw.prestige.grants))
			for (const id of raw.prestige.grants)
				if (
					typeof id === 'string' &&
					Object.prototype.hasOwnProperty.call(EMBER_UPGRADES, id) &&
					EMBER_UPGRADES[id as EmberUpgradeId].maxLevel === 1 &&
					!grants.includes(id as EmberUpgradeId)
				)
					grants.push(id as EmberUpgradeId);
		// an account from before the reworked shop (no `shopVersion`) gets its Embers back once: the old levels were bought under other numbers (lib/emberShopMigration.ts)
		const read = refundOldShop({
			rebirths,
			legacyPoints,
			legacyEarned,
			upgrades,
			...(shopVersion !== undefined ? { shopVersion } : {}),
			...(grants.length ? { grants } : {}),
		});
		const spent = emberSpent(read.upgrades);
		if (spent > legacyEarned) return fail('embers do not add up');
		prestige = { ...read, legacyPoints: legacyEarned - spent };
	}

	// The caps the Ember shop gives (Castle Expansion, Master Masonry, Idol Mastery): a save above the ones it paid for is refused (castle) or has the excess dropped (buildings)
	if (castleLevel > limitOf('castleMaxLevel', { prestige })) return fail('castle level above the cap');
	if (castleUpgrade && castleUpgrade.toLevel > limitOf('castleMaxLevel', { prestige })) return fail('castle upgrade above the cap');
	// the next castle step is priced with the price curve (Castle Expansion steps cost more after rebirth 5); the stored price is never trusted
	if (castleTile.upgradeCost) castleTile.upgradeCost = { ...castleUpgradeCost(castleLevel, prestige.rebirths) };
	if (BUILDINGS_FLAG.enabled) {
		const idolMax = limitOf('idolMaxLevel', { prestige });
		const buildingMax = limitOf('buildingMaxLevel', { prestige });
		for (const { tile } of placed)
			if (tile.building && buildingDef(tile.building)?.kind !== 'idol' && levelOfTile(tile) > buildingLevelCap(castleLevel, buildingMax)) {
				delete tile.building;
				delete tile.buildingLevel;
			}
		// the Ember caps the save really holds cut the running upgrades too (a first Idol build has no level to cut)
		for (let i = buildingUpgrades.length - 1; i >= 0; i--) {
			const { x: ux, y: uy, toLevel: to } = buildingUpgrades[i];
			const at = placed.find((p) => p.x === ux && p.y === uy);
			if (to > 1 && (!at?.tile.building || to > savedUpgradeCapOf(buildingDef(at.tile.building), castleLevel, idolMax, buildingMax)))
				buildingUpgrades.splice(i, 1);
		}
	}

	// An older, smaller bag is padded up to what the save is entitled to (base, Pack Rat, Deep Pockets): a bag only ever grows, it is never cut
	const bagSize = limitOf('bagSize', { merchantUpgrades, prestige });
	if (bag.length < bagSize) bag = [...bag, ...Array.from({ length: bagSize - bag.length }, () => null)];

	// Gems (optional so saves from before they existed stay valid: those players get the starting gems too)
	const gems = raw.gems === undefined ? STARTING_GEMS : int(raw.gems, 0, GEMS_CAP);
	if (gems === null) return fail('gems');

	const playSeconds = num(raw.playSeconds, 0, 1e9);
	if (playSeconds === null) return fail('timers');

	// The merchant's goods (optional: older saves get a fresh shelf on the next tick). Every offer is a full item check.
	// A time below zero (a shelf the server rolled before this game began, which some browsers stored) reads as zero.
	let merchantStock: MerchantStock | null = null;
	if (raw.merchantStock !== undefined && raw.merchantStock !== null) {
		const rawStock = raw.merchantStock;
		if (!isRecord(rawStock)) return fail('merchant stock');
		const at = num(rawStock.at, -1e12, 1e12);
		if (at === null || !Array.isArray(rawStock.offers) || rawStock.offers.length > MERCHANT_GOODS.maxOffers) return fail('merchant stock');
		const offers: ItemInstance[] = [];
		for (const entry of rawStock.offers) {
			const item = readInstance(entry);
			if (typeof item !== 'string') offers.push(item); // an offer that is no longer valid is left off the shelf
		}
		merchantStock = { at: Math.max(0, Math.min(at, playSeconds)), offers };
	}

	const merchantRefreshes = raw.merchantRefreshes === undefined ? 0 : int(raw.merchantRefreshes, 0, 100_000);
	if (merchantRefreshes === null) return fail('merchant refreshes');

	let merchantRefresh: MerchantRefresh = { windowAt: 0, freeUsed: 0, lastAt: 0 };
	if (raw.merchantRefresh !== undefined) {
		const r = raw.merchantRefresh;
		if (!isRecord(r)) return fail('merchant refresh');
		const windowAt = num(r.windowAt, 0, playSeconds);
		const freeUsed = int(r.freeUsed, 0, MERCHANT_GOODS.refresh.freePerWindow);
		const lastAt = num(r.lastAt, 0, playSeconds);
		const paidAt = r.paidAt === undefined ? 0 : num(r.paidAt, -MERCHANT_GOODS.refresh.escalationResetSec, playSeconds);
		if (windowAt === null || freeUsed === null || lastAt === null || paidAt === null) return fail('merchant refresh');
		merchantRefresh = { windowAt, freeUsed, lastAt, paidAt };
	}

	const rawName = typeof raw.playerName === 'string' ? raw.playerName.trim().slice(0, 9) : '';
	const playerClass: PlayerClassId =
		typeof raw.playerClass === 'string' && raw.playerClass in PLAYER_CLASSES ? (raw.playerClass as PlayerClassId) : DEFAULT_PLAYER_CLASS;

	return {
		ok: true,
		state: {
			tiles,
			resources,
			level,
			previousLevel: level.level,
			playerName: rawName || DEFAULT_PLAYER_NAME,
			playerClass,
			characterStats,
			farmLevels,
			farmUpgrades,
			merchantUpgrades,
			clickLevel,
			castleUpgrade,
			prestige,
			freeTiles,
			playSeconds,
			activeChests: chests,
			gems,
			equipment,
			bag,
			playerHp,
			playerMp,
			lootPity,
			autoSellUpTo,
			merchantStock,
			merchantRefreshes,
			merchantRefresh,
			...(BUILDINGS_FLAG.enabled ? { buildingUpgrades, idolLevels } : {}),
			...(discovered.length > 0 ? { discovered } : {}),
		},
	};
};
