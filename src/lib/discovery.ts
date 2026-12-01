import { BIOMES } from '@/config/biomes';
import { BIOME_RULES } from '@/config/biomeRules';
import { isLiveBiome } from '@/config/biomeStage';
import { forEachOwned, type World } from '@/utils/world';

// The biomes an account has met: the account's own list, kept across rebirths (the map and its biomes reset, the discovery does not). Pure; the store adds a biome when a tile of it is bought,
// a rebirth keeps the list, and the server settles it on every save (`settleDiscovered`, called from the pipeline).

/** Longer than any list a save can hold (every live biome once); a longer one is cut. */
const MAX_DISCOVERED = 32;

const ORDER = new Map(Object.keys(BIOMES).map((id, index) => [id, index]));

/** A biome an account can discover: a live biome of the catalog other than the castle and the empty tile, which every map has. */
export const isDiscoverable = (biome: unknown): biome is string =>
	typeof biome === 'string' && biome !== 'castle' && biome !== 'empty' && Object.hasOwn(BIOMES, biome) && isLiveBiome(biome);

const inCatalogOrder = (biomes: Iterable<string>): string[] => [...new Set(biomes)].sort((a, b) => (ORDER.get(a) ?? 0) - (ORDER.get(b) ?? 0));

/** A stored list read back: strings of discoverable biomes only, no repeats, in catalog order (a tolerant reader: anything else reads as nothing discovered). */
export const readDiscovered = (raw: unknown): string[] => (Array.isArray(raw) ? inCatalogOrder(raw.filter(isDiscoverable).slice(0, MAX_DISCOVERED)) : []);

/** The discoverable biomes of the tiles the player owns now. */
export const biomesOnLand = (tiles: World): string[] => {
	const found = new Set<string>();
	forEachOwned(tiles, (tile) => {
		if (isDiscoverable(tile.biome)) found.add(tile.biome);
	});
	return inCatalogOrder(found);
};

/** The list with `biome` added (the same array when it is already in it or is not a discoverable biome), for the store to set without a change when nothing was found. */
export const withBiome = (known: string[] | undefined, biome: string): string[] => {
	const list = known ?? [];
	return !isDiscoverable(biome) || list.includes(biome) ? list : inCatalogOrder([...list, biome]);
};

/** The list with every biome standing on `tiles` added (a rebirth calls it before the map is wiped, so a biome bought since the last save is not lost). */
export const withLand = (known: string[] | undefined, tiles: World): string[] => {
	const list = known ?? [];
	const found = biomesOnLand(tiles);
	return found.every((biome) => list.includes(biome)) ? list : inCatalogOrder([...list, ...found]);
};

/**
 * What the server keeps of a save's `discovered` list: the trusted record (the stored save's list; empty after a New Game), every biome standing on the map now, and the claimed biomes that
 * are legal, meaning a biome the previous save owned a tile of (a rebirth that ran between two saves wiped the land the discovery came from). A claimed biome that none of these explains
 * is left out and reported as `illegal`; the pipeline flags it `discovered_illegal`. A forged list can therefore never grant a biome the map does not hold.
 * An account with no stored save yet (a first upload: an imported or older game) has no map history to check against, so its claim is judged by `unlocked` instead, the biomes its rebirth count lets turn up ({@link unlockedBy}).
 *
 * @category Saves & Server/Accepting a save
 * @order 9
 * @formula
 * discovered = trusted + biomes on the map now + (claimed that the previous save's map held, or that the rebirth count unlocks on a first save)
 * illegal    = claimed - trusted - biomes on the map now - previous save's biomes - unlocked (first save only)
 */
export const settleDiscovered = (
	trusted: readonly string[],
	claimed: readonly string[],
	tiles: World,
	previousBiomes: readonly string[] = [],
	unlocked: readonly string[] = [],
): { discovered: string[]; illegal: string[] } => {
	const onLand = biomesOnLand(tiles);
	const legal = new Set([...trusted, ...onLand, ...previousBiomes.filter(isDiscoverable), ...unlocked]);
	return {
		discovered: inCatalogOrder([...trusted, ...onLand, ...claimed.filter((biome) => legal.has(biome))]),
		illegal: claimed.filter((biome) => !legal.has(biome)),
	};
};

/** The discoverable biomes a run at `rebirths` completed rebirths can have met: the home biomes and every rebirth biome up to that count (`BIOME_RULES.unlockAfterRebirths`). */
export const unlockedBy = (rebirths: number): string[] =>
	Object.keys(BIOMES).filter((biome) => isDiscoverable(biome) && (BIOME_RULES.unlockAfterRebirths[biome] ?? 0) <= rebirths);
