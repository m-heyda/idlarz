import React from 'react';
import { TILE_SIZE } from '@/config/biomes';
import { useBulkTileStore } from '@/stores/bulkTileStore';
import { keyX, keyY } from '@/utils/world';
import '@/styles/MapMarkers.css';

/** The region a bulk click would buy, drawn over the map while the pointer is on a tile that can be bought: green when the whole bundle is affordable, red when it is not. In world px; takes no clicks. */
const BulkPreviewLayer: React.FC = () => {
	const preview = useBulkTileStore((state) => state.preview);
	if (!preview) return null;
	const cls = preview.missing ? 'bulk-cell bulk-cell-no' : 'bulk-cell bulk-cell-ok';
	return (
		<>
			{[...preview.keys].map((key) => (
				<div key={key} className={cls} style={{ left: keyX(key) * TILE_SIZE, top: keyY(key) * TILE_SIZE, width: TILE_SIZE, height: TILE_SIZE }} aria-hidden />
			))}
		</>
	);
};

export default BulkPreviewLayer;
