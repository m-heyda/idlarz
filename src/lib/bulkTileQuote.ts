import { formatCompact } from '@/utils/formatters';
import { economyTiles } from '@/utils/game/tiles';
import { missingFor, regionCells, regionQuote } from '@/lib/tileRegion';
import { tileDiscountOf } from '@/stores/game/economySlice';
import { useGameStore } from '@/stores/gameStore';
import type { BulkPreview } from '@/stores/bulkTileStore';
import { tileKey } from '@/utils/world';
import type { Resources } from '@/types/game';

/** The region a bulk click on (x, y) would buy at this size, with its cost and what is missing, from the game as it is now; null when no tile of it can be bought. */
export const bulkQuote = (x: number, y: number, size: number): BulkPreview | null => {
	const state = useGameStore.getState();
	const cells = regionCells(state.tiles, x, y, size);
	if (cells.length === 0) return null;
	const { bundle } = regionQuote(economyTiles(state.tiles, state.freeTiles), cells.length, tileDiscountOf(state), state.prestige.rebirths);
	return { keys: new Set(cells.map((c) => tileKey(c.x, c.y))), count: cells.length, bundle, missing: missingFor(state.resources, bundle) };
};

/** "4.2B gold, 120M stone": a bundle in words (the three largest parts at most). */
export const missingText = (bundle: Partial<Resources>): string =>
	Object.entries(bundle)
		.sort(([, a], [, b]) => (b ?? 0) - (a ?? 0))
		.slice(0, 3)
		.map(([resource, amount]) => `${formatCompact(amount ?? 0)} ${resource}`)
		.join(', ');
