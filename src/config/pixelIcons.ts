/**
 * All sprites, frames and the map terrain (textures, dual-grid shape atlases, trees, rocks, docks) are committed pictures (the old procedural build, `scripts/pixel/build.py`, was removed in 0.9.11: it could no longer run). The terrain is still made by `python scripts/pixel/terrain_build.py` (Pillow), which writes `public/pixel/terrain/`, `src/config/terrainAtlas.json` and `tests/fixtures/terrain-parity.json`;
 * `python scripts/pixel/terrain_preview.py` renders mock maps to `scripts/pixel/previews/`. Resource icons come from the supplied pictures in `public/pixel/resources/` (padded 32 -> 40 px, committed).
 * Monster art is the exception: it is hand-supplied in `public/pixel/enemies/<biome>/` and never touched by a script. The visual rules (top-down buildings, outlines, palette,
 * ~40 px detail) are in `scripts/pixel/reference/STYLE.md`. Unsorted supplied art waits in `public/pixel/assets_to_assess_and_use/<folder>/` (potions, buildings, map details, trees, ruins ...): each folder has a README with what is inside and what it could be used for, and nothing there is wired into the game until it is registered. Icons are registered in this file; item icons are one JSON line each in `src/config/itemIcons/` (see its README).
 *
 * @title Pixel art pipeline
 * @category Architecture/Art
 * @order 1
 */
// Pixel-art sprite set (committed pictures, rules in scripts/pixel/reference/STYLE.md).
// Sprites are drawn at native size and must be displayed at 1x / integer scales with
// `image-rendering: pixelated`.
import { ITEM_ART_SIZE, ITEM_ICON_SIZE, ITEM_ICONS } from './itemIcons';
import { HARD_LIMITS } from './limits';

const PIXEL_ICON_DIR = '/pixel/icons';
const ITEM_ART_DIR = '/pixel/items';
const CASTLE_ART_DIR = '/pixel/castles';
const UI_ART_DIR = '/pixel/ui';

export { ITEM_ART_SIZE };

/** Item icons come from the registry in config/itemIcons/ (one JSON line each): `art_<id>` is supplied 64 px art, `item_<id>` a built 40 px icon. */
export type ItemArtName = `art_${string}`;
export type ItemIconName = ItemArtName | `item_${string}`;

/** icon name -> its file under public/pixel/items (without .png), for the supplied art only */
const ITEM_ART_FILES = new Map(ITEM_ICONS.flatMap((e) => (e.file ? [[e.icon, e.file] as const] : [])));

const itemIconSizes = Object.fromEntries(ITEM_ICONS.map((e) => [e.icon, e.file ? ITEM_ART_SIZE : ITEM_ICON_SIZE])) as Record<
	ItemIconName,
	readonly [number, number]
>;

const BASE_ICON_SIZES = {
	// resources
	gold: [40, 40],
	wood: [40, 40],
	stone: [40, 40],
	coal: [40, 40],
	food: [40, 40],
	meat: [40, 40],
	// farm products
	eggs: [40, 40],
	milk: [40, 40],
	hide: [40, 40],
	wool: [40, 40],
	// the rebirth currency (Embers; the sprite kept its old name, `legacy`)
	legacy: [40, 40],
	// the premium currency
	diamond: [40, 40],
	// menu buttons + badges
	// Sprite Fusion menu buttons, 64x64 on a stone slab (Sprite Fusion). The header scales them down until the menu is reworked; achievements, settings and gems_pouch (the Gem shop button) are wired; glossary and bag_scroll are not wired yet
	menu_equipment: [64, 64],
	menu_merchant: [64, 64],
	menu_farm: [64, 64],
	menu_crafting: [64, 64],
	menu_legacy: [64, 64],
	menu_achievements: [64, 64],
	menu_settings: [64, 64],
	menu_glossary: [64, 64],
	menu_gems_pouch: [64, 64],
	menu_bag_scroll: [64, 64],
	menu_boss: [64, 64], // the purple crystal face in a frame (the Boss button; file in ui/)
	menu_bestiary: [64, 64], // the stone slab with a stag silhouette (the Bestiary button)
	rank_trophy: [64, 64], // the gold trophy of the Rankings: first place as it is, second and third place recoloured to silver and bronze with CSS (`.ds-rank-trophy`)
	menu_rankings: [64, 64], // the stone slab with the red and gold medal (the Rankings button): the clean slab of the other menu buttons with the medal on it
	comp_glass_vial: [40, 40],
	comp_cured_leather: [40, 40], // the leather roll (cut from the reuse pool, 40 px)
	comp_plank_bundle: [40, 40], // the tied bundle of planks (Sprite Fusion, 32 px padded to 40)
	comp_arcane_essence: [40, 40], // the pink potion (reuse pool art, 40 px): the base of the magic potions
	// refined crafting components (crafting rework 2026-11-19): ingots, cut gems, tools, extracts; recoloured or resampled from the supplied sprites
	comp_copper_ingot: [40, 40],
	comp_copper_nails: [40, 40],
	comp_iron_nails: [40, 40],
	comp_steel_rivets: [40, 40],
	comp_silver_rivets: [40, 40],
	comp_gold_studs: [40, 40],
	comp_iron_ingot: [40, 40],
	comp_steel_ingot: [40, 40],
	comp_silver_ingot: [40, 40],
	comp_gold_ingot: [40, 40],
	comp_obsidian_edge: [40, 40],
	comp_gem_grit: [40, 40],
	comp_polish_cloth: [40, 40],
	comp_stone_block: [40, 40],
	comp_cloth_bolt: [40, 40],
	comp_fine_cloth: [40, 40],
	comp_plank_crate: [40, 40],
	comp_plank_pallet: [40, 40], // two plank bundles on a drawn pallet base
	comp_leather_stack: [40, 40],
	comp_leather_bale: [40, 40],
	comp_dark_powder: [40, 40],
	comp_herb_extract: [40, 40],
	comp_fungal_extract: [40, 40],
	comp_vital_extract: [40, 40],
	comp_cut_amethyst: [40, 40],
	comp_cut_geode: [40, 40],
	comp_cut_crystal: [40, 40],
	comp_cut_emerald: [40, 40],
	comp_cut_moon: [40, 40],
	comp_cut_heart: [40, 40],
	comp_cut_jasper: [40, 40],
	comp_cut_malachite: [40, 40],
	comp_cut_turquoise: [40, 40],
	comp_cut_lapis: [40, 40],
	comp_cut_garnet: [40, 40],
	comp_cut_ruby: [40, 40],
	comp_cut_sapphire: [40, 40],
	skill_heal: [32, 32], // the green lotus of the Heal skill
	skill_stun: [32, 32], // the golden fist of the Stun skill
	water_ripple: [128, 6], // 8 frames of 16x6 (map water, WaterLayer)
	water_ripple_swamp: [96, 5], // 8 frames of 12x5
	water_shimmer: [192, 48], // 4 frames of a whole open-water tile: drifting light dashes (WaterLayer)
	water_bubble: [80, 10], // 8 frames of 10x10: a corruption bubble swelling and popping on a swamp pool (WaterLayer)
	water_fall: [64, 24], // 4 frames of 16x24: a waterfall off a hill's south cliff into a lake
	water_boat: [40, 18], // 2 frames of 20x18: a sailboat; WaterLayer drifts it over open water
	water_dolphin: [120, 24], // 5 poses of 24x24 of a leaping dolphin; WaterLayer moves the pose along the arc
	water_splash: [80, 8], // 4 frames of 20x8: the ring where the dolphin leaves and enters the water
	xp: [40, 40],
	bonus_chest: [32, 32], // the chest alone, for toasts and tooltips (the wooden monster chest)
	chest_iron: [32, 32], // monster chest of the iron tier (IDL-163): the bonus_chest recoloured
	chest_mossy: [32, 32], // monster chest of the mossy tier (IDL-163): the bonus_chest recoloured
	chest_coral: [32, 32], // monster chest of the coral tier (IDL-163): the bonus_chest recoloured
	chest_frost: [32, 32], // monster chest of the frost tier (IDL-163): the bonus_chest recoloured
	chest_magma: [32, 32], // monster chest of the magma tier (IDL-163): the bonus_chest recoloured
	chest_royal: [32, 32], // monster chest of the royal tier (IDL-163): the bonus_chest recoloured
	chest_arcane: [32, 32], // monster chest of the arcane tier (IDL-163): the bonus_chest recoloured
	chest_map: [48, 40], // the map pickup: chest on a grass patch
	chest_map_anim: [192, 40], // 4 idle frames of chest_map (lock and lid glints)
	// twinkle strips: 6 frames of the sprite with glints that swell and fade
	gold_shine: [240, 40],
	legacy_shine: [240, 40],
	diamond_shine: [240, 40],
	res_crystal_shine: [240, 40],
	res_sapphire_shine: [240, 40],
	res_mana_shine: [240, 40],
	res_mystery_shine: [240, 40],
	// reserved late-game art (no game resource yet, see RESERVED_RESOURCES below)
	res_iron: [40, 40],
	res_herbs: [40, 40],
	res_sap: [40, 40],
	res_spores: [40, 40],
	res_frostshard: [40, 40],
	res_pearls: [40, 40],
	res_salt: [40, 40],
	res_venom: [40, 40],
	res_dye: [40, 40],
	res_royal_jelly: [40, 40],
	res_corrupted_core: [40, 40],
	res_scrap_steel: [40, 40],
	res_magma_shard: [40, 40],
	res_fish: [40, 40],
	res_mana: [40, 40],
	res_crystal: [40, 40],
	res_sapphire: [40, 40],
	res_mystery: [40, 40],
	unknown: [11, 14],
	// portraits: full figure per hero class
	// equipment slots
	equip_head: [40, 40],
	equip_shoulder: [40, 40],
	equip_hands: [40, 40],
	equip_cape: [40, 40],
	equip_charm: [40, 40],
	equip_belt: [40, 40],
	equip_neck: [40, 40],
	equip_chest: [40, 40],
	equip_mainHand: [40, 40],
	equip_offHand: [40, 40],
	equip_legs: [40, 40],
	equip_feet: [40, 40],
	equip_ring: [40, 40],
	// monsters: 2-frame idle sheets (frame width x 2)
	// castles: castle_1..castle_15 (one per upgrade level; 11-15 are the Castle Expansion levels) and castle_skin_1..14 (premium skins, sold in the Gem shop: `config/castleSkins.ts`) live in public/pixel/castles.
	// 64px, drawn centred on the 48px castle tile so they spill 8px over the neighbours.
	castle_1: [64, 64],
	castle_2: [64, 64],
	castle_3: [64, 64],
	castle_4: [64, 64],
	castle_5: [64, 64],
	castle_6: [64, 64],
	castle_7: [64, 64],
	castle_8: [64, 64],
	castle_9: [64, 64],
	castle_10: [64, 64],
	castle_11: [64, 64],
	castle_12: [64, 64],
	castle_13: [64, 64],
	castle_14: [64, 64],
	castle_15: [64, 64],
	castle_skin_1: [64, 64],
	castle_skin_2: [64, 64],
	castle_skin_3: [64, 64],
	castle_skin_4: [64, 64],
	castle_skin_5: [64, 64],
	castle_skin_6: [64, 64],
	castle_skin_7: [64, 64],
	castle_skin_8: [64, 64],
	castle_skin_9: [64, 64],
	castle_skin_10: [64, 64],
	castle_skin_12: [64, 64],
	castle_skin_13: [64, 64],
	castle_skin_14: [64, 64],
	// map: one icon per biome
	biome_forest: [32, 32],
	biome_plains: [32, 32],
	biome_hills: [32, 32],
	biome_swamp: [32, 32],
	biome_tundra: [32, 32],
	biome_lake: [32, 32],
	biome_coast: [32, 32],
	// buildings, 3/4 view on a transparent 48x60 canvas anchored at the tile bottom (the foundation is terrain art)
	// farm animals
	// Sprite Fusion art, 96x96 (drawn at half size on the farm); sheep, duck and rooster are not used yet
	animal_chicken_1: [96, 96],
	animal_chicken_2: [96, 96],
	animal_cow_1: [96, 96],
	animal_cow_2: [96, 96],
	animal_pig: [96, 96],
	animal_sheep: [96, 96],
	animal_duck: [96, 96],
	animal_rooster: [96, 96],
	// meadow around the pen
	meadow_tree: [56, 72],
	meadow_pine: [48, 76],
	meadow_bush: [40, 30],
	meadow_rocks: [36, 26],
	meadow_flowers: [36, 30],
	meadow_stump: [30, 32],
	meadow_mushrooms: [28, 26],
	meadow_pond: [80, 48],
} as const;

export const PIXEL_ICON_SIZES: Readonly<Record<keyof typeof BASE_ICON_SIZES | ItemIconName, readonly [number, number]>> = {
	...BASE_ICON_SIZES,
	...itemIconSizes,
};

export type PixelIconName = keyof typeof BASE_ICON_SIZES | ItemIconName;

/** Is this icon one of the supplied 64 px item art files (the registry, config/itemIcons/)? */
export const isItemArt = (name: string): name is ItemArtName => ITEM_ART_FILES.has(name);

export const pixelIconSrc = (name: PixelIconName) => {
	if (isItemArt(name)) return `${ITEM_ART_DIR}/${ITEM_ART_FILES.get(name)}.png`;
	const dir = name.startsWith('castle_') ? CASTLE_ART_DIR : name.startsWith('menu_') ? UI_ART_DIR : PIXEL_ICON_DIR;
	return `${dir}/${name}.png`;
};

// Resource key -> sprite. Resources without an entry fall back to their emoji.
export const RESOURCE_PIXEL_ICONS: Partial<Record<string, PixelIconName>> = {
	gold: 'gold',
	wood: 'wood',
	stone: 'stone',
	coal: 'coal',
	food: 'food',
	meat: 'meat',
	eggs: 'eggs',
	milk: 'milk',
	hide: 'hide',
	wool: 'wool',
	embers: 'legacy', // the rebirth currency (not a Resources key); the sprite kept its old file name
	gems: 'diamond', // the premium currency (its own balance, not a Resources key)
	xp: 'xp',
	// the T3 extracts (iron ore keeps the icon that was reserved for it)
	herbs: 'res_herbs',
	sap: 'res_sap',
	ironOre: 'res_iron',
	spores: 'res_spores',
	frostshard: 'res_frostshard',
	pearls: 'res_pearls',
	salt: 'res_salt',
	venom: 'res_venom',
	dye: 'res_dye',
	royalJelly: 'res_royal_jelly',
	corruptedCore: 'res_corrupted_core',
	scrapSteel: 'res_scrap_steel',
	magmaShard: 'res_magma_shard', // the crystal icon recoloured to the lava palette
};

// Sprites that twinkle: name -> its 6-frame strip (see the .px-shine class)
export const SHINE_SHEETS: Partial<Record<PixelIconName, PixelIconName>> = {
	gold: 'gold_shine',
	legacy: 'legacy_shine',
	diamond: 'diamond_shine',
	res_crystal: 'res_crystal_shine',
	res_sapphire: 'res_sapphire_shine',
	res_mana: 'res_mana_shine',
	res_mystery: 'res_mystery_shine',
};
export const SHINE_FRAMES = 6;

// Equipment slot -> its pixel icon (both ring slots share one sprite)
export const EQUIPMENT_PIXEL_ICONS: Record<string, PixelIconName> = {
	head: 'equip_head',
	shoulder: 'equip_shoulder',
	hands: 'equip_hands',
	cape: 'equip_cape',
	charm: 'equip_charm',
	neck: 'equip_neck',
	chest: 'equip_chest',
	mainHand: 'equip_mainHand',
	offHand: 'equip_offHand',
	legs: 'equip_legs',
	feet: 'equip_feet',
	ring1: 'equip_ring',
	ring2: 'equip_ring',
	belt: 'equip_belt',
};

/**
 * Farm animal id -> its sprites. Chickens and cows come in two looks, the others in one. Which look an animal wears is {@link animalIcon}.
 *
 * @category Architecture/Art
 */
export const ANIMAL_PIXEL_ICONS: Record<string, readonly PixelIconName[]> = {
	chicken: ['animal_chicken_1', 'animal_chicken_2'],
	pig: ['animal_pig'],
	cow: ['animal_cow_1', 'animal_cow_2'],
	sheep: ['animal_sheep'],
};

/**
 * The sprite one animal wears: a stable pick among its kind's looks from a hash of `seed` (the farm uses the animal's key, e.g. `chicken-3`),
 * so a chicken keeps its look between renders and visits and a flock is mixed. Without a seed it is the kind's first look (shop cards, tutorial).
 * Pure: no random numbers.
 *
 * @category Architecture/Art
 * @formula look = ANIMAL_PIXEL_ICONS[kind][hash(seed) mod number of looks], hash(s) = fold h = h*31 + charCode, from h = 7
 */
export const animalIcon = (kind: string, seed?: string): PixelIconName => {
	const looks = ANIMAL_PIXEL_ICONS[kind];
	if (!seed || looks.length === 1) return looks[0];
	let h = 7;
	for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
	return looks[h % looks.length];
};

/** The farm sprites whose art looks to the right (head on the right); every other animal sprite looks left. The farm mirrors an animal so it always walks the way it looks. */
const FACES_RIGHT: ReadonlySet<PixelIconName> = new Set<PixelIconName>([
	'animal_cow_1',
	'animal_cow_2',
	'animal_pig',
	'animal_sheep',
	'animal_duck',
	'animal_rooster',
]);

/** Whether this animal sprite looks to the right without a flip (see {@link FACES_RIGHT}). */
export const facesRight = (icon: PixelIconName): boolean => FACES_RIGHT.has(icon);

// Biome -> map icon (the 'empty' biome has none; the castle uses castle_<level>)
export const BIOME_PIXEL_ICONS: Record<string, PixelIconName | undefined> = {
	forest: 'biome_forest',
	plains: 'biome_plains',
	hills: 'biome_hills',
	swamp: 'biome_swamp',
	tundra: 'biome_tundra',
	lake: 'biome_lake',
	coast: 'biome_coast',
};

export const castleIconName = (level: number): PixelIconName =>
	`castle_${Math.max(1, Math.min(HARD_LIMITS.castleMaxLevel, Math.floor(level)))}` as PixelIconName;

/**
 * Art-only resources for a later end-game / rebirth system. They are NOT in `Resources` or
 * RESOURCE_PIXEL_ICONS on purpose: nothing in the game produces or spends them yet.
 */
export const RESERVED_RESOURCES: Record<string, PixelIconName> = {
	iron: 'res_iron',
	fish: 'res_fish',
	mana: 'res_mana',
	crystal: 'res_crystal',
	sapphire: 'res_sapphire',
	randomItem: 'res_mystery',
};
