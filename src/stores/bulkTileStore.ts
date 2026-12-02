import { create } from 'zustand';
import { BULK_SIZES, bulkSizeFrom, nextBulkSize, type BulkSize } from '@/lib/tileRegion';
import { readStringPref, writeStringPref } from '@/lib/uiPrefs';
import type { Resources } from '@/types/game';

// The view side of bulk tile buying: the size the toggle under the minimap is set to (kept in this browser) and the preview of the region under the pointer. Nothing here is game state; the purchase itself is `buyTileRegion` in the game store.

export interface BulkPreview {
	/** The tiles the click would buy (`tileKey`s) and how many */
	keys: ReadonlySet<number>;
	count: number;
	/** What the bundle costs and what is missing to pay it (null = affordable) */
	bundle: Partial<Resources>;
	missing: Partial<Resources> | null;
}

interface BulkTileState {
	size: BulkSize;
	preview: BulkPreview | null;
	/** Cycles off, 3x3, 6x6, 9x9, off */
	cycle: () => void;
	setSize: (size: BulkSize) => void;
	setPreview: (preview: BulkPreview | null) => void;
}

export const useBulkTileStore = create<BulkTileState>((set, get) => ({
	size: bulkSizeFrom(readStringPref('bulkTiles')),
	preview: null,
	cycle: () => get().setSize(nextBulkSize(get().size)),
	setSize: (size) => {
		writeStringPref('bulkTiles', String(size));
		set({ size, preview: null });
	},
	setPreview: (preview) => set({ preview }),
}));

export { BULK_SIZES };
