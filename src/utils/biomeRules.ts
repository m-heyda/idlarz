import { BIOMES, BIOME_SPAWN, SPECIAL_SINGLE_TYPE_BIOMES, EMPTY_BIOMES } from '@/config/biomes';
import { isLiveBiome } from '@/config/biomeStage';
import { BIOME_RULES } from '@/config/biomeRules';
import type { BiomeType, Tile } from '@/types/game';
import { castleDistance } from '@/lib/distance';
import { getTile, type World } from '@/utils/world';

/** Whether a biome may turn up on one tile, and why not. */
export interface BiomeVerdict {
	biome: BiomeType;
	allowed: boolean;
	reason?: string; // why it is blocked
	extends?: boolean; // continues a biome already touching this tile (4-neighbour)
}

const SIDES4: [number, number][] = [
	[0, -1],
	[1, 0],
	[0, 1],
	[-1, 0],
];
const SIDES8: [number, number][] = [
	[-1, -1],
	[0, -1],
	[1, -1],
	[-1, 0],
	[1, 0],
	[-1, 1],
	[0, 1],
	[1, 1],
];

const label = (b: string) => BIOMES[b]?.label ?? b;
const ownedBiome = (t: Tile | undefined): BiomeType | null => (t?.isOwned && t.biome !== 'castle' ? t.biome : null);

/** Biomes of the owned non-castle neighbours: 4-neighbours and all 8. */
export function neighbourBiomes(tiles: World, x: number, y: number) {
	const pick = (sides: [number, number][]) => sides.map(([dx, dy]) => ownedBiome(getTile(tiles, x + dx, y + dy))).filter((b): b is BiomeType => b !== null);
	return { four: pick(SIDES4), eight: pick(SIDES8) };
}

/** An owned non-castle tile with no same-biome 4-neighbour: a 1x1 speck that the next purchase beside it should join. */
function isLonely(tiles: World, x: number, y: number): boolean {
	const biome = ownedBiome(getTile(tiles, x, y));
	return biome !== null && !SIDES4.some(([dx, dy]) => getTile(tiles, x + dx, y + dy)?.biome === biome);
}

/** Every biome a purchase can produce at some point (castle, empty and the dev-only biomes of config/biomeStage.ts are not); which of them are allowed now depends on purchases and rebirths ({@link biomeVerdicts}). */
export const SELECTABLE_BIOMES = Object.keys(BIOMES).filter(
	(name) => !SPECIAL_SINGLE_TYPE_BIOMES.includes(name as BiomeType) && !EMPTY_BIOMES.includes(name as BiomeType) && isLiveBiome(name),
) as BiomeType[];

/**
 * Weight multiplier of a biome on a tile `distance` from the castle (see `BIOME_RULES.distanceWeights`): the basic biomes fade to a floor far from home,
 * a rebirth biome with a minimum distance ramps up from there.
 */
export function distanceWeight(biome: BiomeType, distance: number): number {
	const w = BIOME_RULES.distanceWeights;
	const min = BIOME_RULES.minCastleDistance[biome];
	if (min !== undefined) return w.newMaxWeight * Math.min(1, Math.max(0, distance - min + 1) / w.rampTiles);
	if (distance <= w.basicFadeFrom) return 1;
	const t = Math.min(1, (distance - w.basicFadeFrom) / (w.basicFadeTo - w.basicFadeFrom));
	return 1 - t * (1 - w.basicFloor);
}

/** Verdict for each biome a purchase can produce on tile (x, y) after `purchased` purchases in a run that follows `rebirths` completed rebirths (0 = a first run). */
export function biomeVerdicts(tiles: World, x: number, y: number, purchased: number, rebirths = 0): BiomeVerdict[] {
	const { four, eight } = neighbourBiomes(tiles, x, y);
	const hasWater = eight.some((b) => b === 'lake' || b === 'coast');
	const distance = castleDistance({ x, y });
	return SELECTABLE_BIOMES.map((biome) => {
		const ext = four.includes(biome);
		const needRebirths = BIOME_RULES.unlockAfterRebirths[biome] ?? 0;
		if (rebirths < needRebirths) return { biome, allowed: false, reason: `Unlocks after rebirth ${needRebirths}` };
		const minDistance = BIOME_RULES.minCastleDistance[biome] ?? 0;
		if (distance < minDistance) return { biome, allowed: false, reason: `Only ${minDistance}+ tiles from the castle` };
		const unlock = BIOME_RULES.unlockAfterPurchases[biome] ?? 0;
		if (purchased < unlock) return { biome, allowed: false, reason: `Unlocks after ${unlock} tiles` };
		if (!BIOME_RULES.neutral.includes(biome)) {
			if (BIOME_RULES.needsWater.includes(biome) && !hasWater) return { biome, allowed: false, reason: 'Needs water nearby' };
			for (const [a, b] of BIOME_RULES.conflicts) {
				const other = biome === a ? b : biome === b ? a : null;
				if (other && eight.includes(other as BiomeType)) return { biome, allowed: false, reason: `Not next to ${label(other)}` };
			}
		}
		return { biome, allowed: true, extends: ext };
	});
}

const DIAGONALS: [number, number][] = [
	[-1, -1],
	[1, -1],
	[1, 1],
	[-1, 1],
];

/**
 * What the four 2x2 blocks round (x, y) say about the new tile, to keep two tiles of a biome from touching only at a corner
 * (the dual-grid then pinches them into a neck or a stray blob, never a clean shore):
 *   `avoid`   biomes that would meet a diagonal tile of the same biome with both tiles between them owned and different;
 *   `require` biomes of a diagonal pair of owned tiles whose fourth corner is owned and different: the new tile must join them.
 */
function saddleRules(tiles: World, x: number, y: number): { avoid: Set<BiomeType>; require: Set<BiomeType> } {
	const avoid = new Set<BiomeType>();
	const require = new Set<BiomeType>();
	for (const [dx, dy] of DIAGONALS) {
		const diag = getTile(tiles, x + dx, y + dy);
		const o1 = getTile(tiles, x + dx, y);
		const o2 = getTile(tiles, x, y + dy);
		if (diag && o1 && o2 && o1.biome !== diag.biome && o2.biome !== diag.biome && diag.biome !== 'castle') avoid.add(diag.biome);
		if (diag && o1 && o2 && o1.biome === o2.biome && o1.biome !== diag.biome && o1.biome !== 'castle') require.add(o1.biome);
	}
	return { avoid, require };
}

/** Pick one by weight from [item, weight][] using a [0,1) roll. */
function weighted<T>(items: [T, number][], roll: number): T {
	const total = items.reduce((s, [, w]) => s + w, 0);
	let r = roll * total;
	for (const [item, w] of items) {
		r -= w;
		if (r < 0) return item;
	}
	return items[items.length - 1][0];
}

/**
 * The biome of a random purchase on (x, y): first a chance to continue an adjoining area (stronger with every extra
 * same-biome neighbour), otherwise a weighted roll among everything the rules allow. Water still pulls water and shore
 * (BIOME_SPAWN). Always returns an allowed biome (plains is never blocked).
 *
 * Which biome a purchase becomes is **rolled when you buy; there is no picker**. Rules and numbers are `BIOME_RULES` in `src/config/biomeRules.ts` and `BIOME_SPAWN` in `src/config/biomes.ts`.
 *
 * - Plains, forest, hills and lake from the start; swamp after 12 purchases (and 6 tiles from the castle), tundra after 25 (and 10 tiles out); coast only beside a lake or coast.
 * - The rebirth biomes need completed rebirths (`BIOME_RULES.unlockAfterRebirths`): jungle after 1, fields 2, blossom orchard 3, blight 4, battlefield 5, lava fields 6. `rebirths` is `prestige.rebirths`;
 *   below it the biome is never allowed, so it can neither be rolled nor copied from a neighbour.
 * - Never adjacent (8 neighbours): tundra-swamp, tundra-coast, hills-coast, blight-lake, blight-coast, blight-orchard, battlefield-swamp, jungle-tundra, lava-lake, lava-coast, lava-tundra. Plains is neutral.
 * - Clustering: a base chance to copy a neighbouring biome (forest 60, hills 55, lake 50, swamp 55, tundra 65, plains 45, coast 40, jungle 55, fields 55, orchard 55, blight 60, battlefield 55, lava 60)
 *   plus 10 per extra same-biome 4-neighbour, capped at 90%; a lone tile joins a neighbour with `buddyPct` 100.
 * - Swamp, tundra and the rebirth biomes also need distance from the castle (`BIOME_RULES.minCastleDistance`, Chebyshev): swamp 6, tundra 10, jungle 10, fields 14, orchard 18, blight 22, battlefield 22, lava 26. Nearer it is never allowed,
 *   so it cannot be rolled or copied from a neighbour there.
 * - Otherwise a weighted roll: every biome 1, coast 0.6, lake and coast likelier beside water. The weight then leans with the castle distance (`distanceWeight`): basic biomes fade
 *   from x1 at 10 tiles to x0.25 at 30, a biome with a minimum distance ramps from x3/8 at that distance to x3 eight tiles further.
 * - The start ring (the four free tiles) is plains and forest only, at least two plains ({@link generateStartRing}).
 *
 * @category Economy/Biomes
 * @order 1
 */
export function rollBiome(tiles: World, x: number, y: number, purchased: number, random: () => number = Math.random, rebirths = 0): BiomeType {
	const everyAllowed = biomeVerdicts(tiles, x, y, purchased, rebirths)
		.filter((v) => v.allowed)
		.map((v) => v.biome);
	const { four } = neighbourBiomes(tiles, x, y);

	// No corner-only contacts (see saddleRules): join the pair that needs it, otherwise stay off the biomes that would pinch.
	const saddle = saddleRules(tiles, x, y);
	const required = [...saddle.require].filter((b) => everyAllowed.includes(b));
	if (required.length) return required[Math.floor(random() * required.length)];
	const unpinched = everyAllowed.filter((b) => !saddle.avoid.has(b));
	const allowed = unpinched.length ? unpinched : everyAllowed;

	// Buddy rule: join a lone neighbour, so every biome ends up at least two tiles big.
	const lonely = SIDES4.filter(([dx, dy]) => isLonely(tiles, x + dx, y + dy))
		.map(([dx, dy]) => getTile(tiles, x + dx, y + dy)!.biome)
		.filter((b) => allowed.includes(b));
	if (lonely.length && random() * 100 < BIOME_RULES.cluster.buddyPct) return lonely[Math.floor(random() * lonely.length)];

	// A gap (every side owned) can never be joined later, so it must continue a neighbour.
	const ownedSides = SIDES4.filter(([dx, dy]) => getTile(tiles, x + dx, y + dy) !== undefined).length;
	if (ownedSides === 4) {
		const fits = four.filter((b) => allowed.includes(b));
		if (fits.length) return fits[Math.floor(random() * fits.length)]; // a biome on more sides is likelier
	}

	const copyable = [...new Set(four)].filter((b) => allowed.includes(b) && !BIOME_RULES.cluster.neverCopy.includes(b));
	if (copyable.length) {
		const pick = copyable.length === 1 ? copyable[0] : copyable[Math.floor(random() * copyable.length)];
		const same = four.filter((b) => b === pick).length;
		const pct = Math.min(BIOME_RULES.cluster.capPct, (BIOME_RULES.cluster.basePct[pick] ?? 40) + BIOME_RULES.cluster.perExtraNeighbourPct * (same - 1));
		if (random() * 100 < pct) return pick;
	}

	const distance = castleDistance({ x, y });
	const nearLake = four.includes('lake');
	const nearCoast = four.includes('coast');
	const weights = allowed.map((b): [BiomeType, number] => {
		let w = (BIOME_SPAWN.weights[b] ?? 1) * distanceWeight(b, distance);
		if (nearLake) w *= BIOME_SPAWN.nearLake[b] ?? 1;
		if (nearCoast) w *= BIOME_SPAWN.nearCoast[b] ?? 1;
		return [b, w];
	});
	return weighted(weights, random());
}

/** The four starting tiles beside the castle: north, east, south, west. */
export const RING: [number, number][] = [
	[0, -1],
	[1, 0],
	[0, 1],
	[-1, 0],
];

/**
 * The castle's four starting neighbours for a new game: the basic biomes (plains most), always at least `minPlains`
 * plains and never more than `maxOfOther` of any other biome. Retries with the same random source until it fits.
 *
 * @category Economy/Biomes
 * @order 3
 */
export function generateStartRing(random: () => number = Math.random): BiomeType[] {
	const { weights, minPlains, maxOfOther } = BIOME_RULES.startRing;
	const entries = Object.entries(weights) as [BiomeType, number][];
	for (let attempt = 0; attempt < 50; attempt++) {
		const ring = RING.map(() => weighted(entries, random()));
		const count = (b: string) => ring.filter((r) => r === b).length;
		if (count('plains') >= minPlains && entries.every(([b]) => b === 'plains' || count(b) <= maxOfOther)) return ring;
	}
	return RING.map((_, i) => (i < 2 ? 'plains' : 'forest')) as BiomeType[];
}
