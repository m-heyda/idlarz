import React from 'react';
import { HoverTip } from '../../../packages/design-system/src/components/primitives';
import { HintTooltip } from '../../../packages/design-system/src/components/tooltips';
import { MARK_BUTTONS } from '@/config/mapMarks';
import { useMapMarks } from './useMapMarks';
import { useBulkTileStore } from '@/stores/bulkTileStore';
import { useGameStore } from '@/stores/gameStore';
import { missingText } from '@/lib/bulkTileQuote';
import { formatCompact } from '@/utils/formatters';
import '@/styles/MapMarkers.css';

// The three small buttons under the minimap (IDL-376): highlight the chests, the ores or the monsters on the map (`MapMarkers`). It is one choice: pressing one switches the others off, pressing the lit one switches it off (`chooseMark`). The choice is remembered
// in this browser (a view option, not game state); the Kingdom overview's "Find on the map" cards press the same marks. They live in the top right stack, outside the map's click area (a press on them pays no click gold).

/** Bulk tile buying is offered from this many owned tiles (a player with a few tiles has no use for it) */
const BULK_FROM_TILES = 100;

const MapHighlightBar: React.FC = () => {
	const { on, choose } = useMapMarks();
	const size = useBulkTileStore((state) => state.size);
	const preview = useBulkTileStore((state) => state.preview);
	const owned = useGameStore((state) => state.tiles.stats.owned);
	const showBulk = owned >= BULK_FROM_TILES;

	// Escape switches bulk buying off
	React.useEffect(() => {
		if (size === 0) return;
		const off = (e: KeyboardEvent) => {
			if (e.key === 'Escape') useBulkTileStore.getState().setSize(0);
		};
		window.addEventListener('keydown', off);
		return () => window.removeEventListener('keydown', off);
	}, [size]);

	return (
		<div data-map-highlight-bar className='ds-root map-mark-bar'>
			{MARK_BUTTONS.map(({ pref, label, icon, text, size, shift }) => (
				<HoverTip key={pref} placement='below' align='center' tip={<HintTooltip title={label} text={text} />}>
					<button
						type='button'
						className='map-mark-btn'
						data-active={on[pref] ? 'true' : undefined}
						aria-pressed={on[pref]}
						aria-label={label}
						onClick={() => choose(pref)}
					>
						{/* eslint-disable-next-line @next/next/no-img-element */}
						<img src={icon} alt='' draggable={false} style={{ width: size, height: size, transform: `translate(${shift[0]}px, ${shift[1]}px)` }} />
					</button>
				</HoverTip>
			))}
			{showBulk && (
				<HoverTip
					placement='below'
					align='center'
					tip={
						<HintTooltip
							title='Bulk buy tiles'
							text='Press to cycle off, 3x3, 6x6 and 9x9. While on, a click on a tile you can buy buys the whole square, all or nothing, at the normal price of each tile. Esc turns it off.'
						/>
					}
				>
					<button
						type='button'
						className='map-mark-btn'
						data-active={size > 0 ? 'true' : undefined}
						aria-pressed={size > 0}
						aria-label='Bulk buy tiles'
						onClick={() => useBulkTileStore.getState().cycle()}
					>
						<svg width='18' height='18' viewBox='0 0 18 18' aria-hidden style={{ opacity: size > 0 ? 1 : 0.8 }}>
							{[0, 1, 2].flatMap((cx) =>
								[0, 1, 2].map((cy) => <rect key={`${cx}${cy}`} x={1 + cx * 6} y={1 + cy * 6} width='4.5' height='4.5' fill='#f0d27a' />),
							)}
						</svg>
						{size > 0 && <span className='map-bulk-size'>{size}</span>}
					</button>
				</HoverTip>
			)}
			{showBulk && size > 0 && preview && (
				<div className='map-bulk-line' data-short={preview.missing ? 'true' : undefined}>
					{size}x{size}: {preview.count} tiles, {formatCompact(preview.bundle.gold ?? 0)} gold
					{preview.missing ? `. Need ${missingText(preview.missing)} more` : ''}
				</div>
			)}
		</div>
	);
};

export default MapHighlightBar;
