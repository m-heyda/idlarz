import { MAX_OWNED_TILES, hasOwnedNeighbour, inRange, isOwnedAt, ownedCount, tileKey, type World } from '@/utils/world';
import { calculateTileCost, tileCostAsResources } from '@/utils/game/costs';
import type { Resources } from '@/types/game';

// Buying tiles in bulk (0.9.11): a region of 3x3, 6x6 or 9x9 tiles in one click. Pure: which tiles a click would buy, in which order, and what they cost. The store action (`buyTileRegion`) and the preview on the map both use these, so what the
// preview shows is exactly what the click does.

/** The sizes of a bulk purchase (a side in tiles); 0 is the single-tile click. */
export const BULK_SIZES = [0, 3, 6, 9] as const;
export type BulkSize = (typeof BULK_SIZES)[number];

/** The next size when the toggle is pressed: off, 3x3, 6x6, 9x9, off again. */
export const nextBulkSize = (size: BulkSize): BulkSize => BULK_SIZES[(BULK_SIZES.indexOf(size) + 1) % BULK_SIZES.length];

/** A size read back from storage: anything unknown is off. */
export const bulkSizeFrom = (raw: unknown): BulkSize => {
	const n = Number(raw);
	return (BULK_SIZES as readonly number[]).includes(n) ? (n as BulkSize) : 0;
};

const SIDES: readonly (readonly [number, number])[] = [
	[1, 0],
	[-1, 0],
	[0, 1],
	[0, -1],
];

/** Where the square starts on one axis: it grows away from the owned land. A tile with owned land on its low side starts there and grows up, one with owned land on its high side grows down, otherwise the square is centred on it. */
const start = (at: number, size: number, ownedLow: boolean, ownedHigh: boolean): number =>
	ownedLow ? at : ownedHigh ? at - size + 1 : at - Math.floor(size / 2);

/**
 * The tiles a bulk click on the unowned tile (x, y) buys, in the order they are bought. The square of `size` x `size` grows away from the owned land (see {@link start}); only the cells that can really be bought stay: unowned, inside the world, and
 * touching the owned land or a cell bought before them (so the land stays in one piece, exactly like single purchases would), nearest cells first. At most as many as the world's tile limit still allows. A click on a tile that cannot be bought gives none.
 *
 * @category Economy/Tiles
 * @order 4
 */
export const regionCells = (world: World, x: number, y: number, size: number): { x: number; y: number }[] => {
	if (!inRange(x, y) || isOwnedAt(world, x, y) || !hasOwnedNeighbour(world, x, y)) return [];
	const side = Math.max(1, Math.floor(size));
	const owned = (dx: number, dy: number) => isOwnedAt(world, x + dx, y + dy);
	const x0 = start(x, side, owned(-1, 0), owned(1, 0));
	const y0 = start(y, side, owned(0, -1), owned(0, 1));
	const inSquare = (cx: number, cy: number) => cx >= x0 && cx < x0 + side && cy >= y0 && cy < y0 + side;
	const room = Math.max(0, MAX_OWNED_TILES - ownedCount(world));
	const taken = new Set<number>();
	const order: { x: number; y: number }[] = [];
	// breadth first from the clicked tile, so the cells nearest to it are bought first and every cell touches land that is already owned
	const queue: [number, number][] = [[x, y]];
	taken.add(tileKey(x, y));
	while (queue.length > 0 && order.length < room) {
		const [cx, cy] = queue.shift()!;
		order.push({ x: cx, y: cy });
		for (const [dx, dy] of SIDES) {
			const nx = cx + dx;
			const ny = cy + dy;
			if (!inSquare(nx, ny) || !inRange(nx, ny) || isOwnedAt(world, nx, ny) || taken.has(tileKey(nx, ny))) continue;
			taken.add(tileKey(nx, ny));
			queue.push([nx, ny]);
		}
	}
	return order;
};

/** The price of a bundle: each tile costs what the next single purchase would at that moment, so the region is exactly the sum of the sequential prices (no bulk discount, no bulk surcharge). */
export interface RegionQuote {
	count: number;
	/** Gold and every extra resource the tiles ask for, summed */
	bundle: Partial<Resources>;
}

/**
 * What buying `count` tiles in a row costs, starting when `ownedNow` tiles count for the price (`economyTiles`), with this Charisma-type discount (percent) and after `rebirths` rebirths (the price curve): the sum of `calculateTileCost(ownedNow + i)` for i = 0..count-1.
 *
 * @category Economy/Tiles
 * @order 5
 * @formula
 * region(n, k) = sum for i in 0..k-1 of calculateTileCost(n + i, discount, rebirths)
 */
export const regionQuote = (ownedNow: number, count: number, discountPercent: number, rebirths = 0): RegionQuote => {
	const bundle: Partial<Resources> = {};
	for (let i = 0; i < count; i++)
		for (const [resource, amount] of Object.entries(tileCostAsResources(calculateTileCost(ownedNow + i, discountPercent, rebirths)))) {
			const key = resource as keyof Resources;
			bundle[key] = (bundle[key] ?? 0) + (amount ?? 0);
		}
	return { count, bundle };
};

/** What is missing to pay a bundle (only the resources that fall short), or null when it can be paid. */
export const missingFor = (resources: Resources, bundle: Partial<Resources>): Partial<Resources> | null => {
	const missing: Partial<Resources> = {};
	for (const [resource, amount] of Object.entries(bundle)) {
		const short = (amount ?? 0) - resources[resource as keyof Resources];
		if (short > 0) missing[resource as keyof Resources] = short;
	}
	return Object.keys(missing).length > 0 ? missing : null;
};
