import React, { memo, useState } from 'react';
import { TileProps, type MonsterType } from '@/types/game';
import { CASTLE_X, CASTLE_Y } from '@/config/castle';
import { limitOf } from '@/lib/limits';
import { TILE_SIZE } from '@/config/biomes';
import { useMapSource } from './mapSource';
import { castleLevelOf, inCastleRange, MAX_CASTLE_RANGE_RADIUS } from '@/lib/castleWard';
import { getTile } from '@/utils/world';
import { cn } from '@/lib/utils';
import audioManager from '@/utils/audioManager';
import PixelIcon, { PixelSheet } from './PixelIcon';
import CastleSprite from './CastleSprite';
import CastleTimerBadge from './CastleTimerBadge';
import { castleTimerLabel } from '@/lib/castleTimer';
import PetSprite from './pets/PetSprite';
import { usePetStore } from '@/stores/petStore';
import { useBulkTileStore } from '@/stores/bulkTileStore';
import { bulkQuote, missingText } from '@/lib/bulkTileQuote';
import { notify } from '@/lib/notices';
import { usePetWorkStore } from '@/stores/petWorkStore';
import { maxLevelOf, monsterAt } from '@/lib/monsters';
import { useWindowStore } from '@/stores/windowStore';
import { useUiStore } from '@/stores/uiStore';
import { useGameStore } from '@/stores/gameStore';
import { useViewStore } from '@/stores/viewStore';
import { useTipDismiss } from '@/hooks/useTipDismiss';
import TileMonster from './TileMonster';
import TileTooltip from './TileTooltip';
import { openTileMenu } from './TileMenu';
import { buildingDef } from '@/catalog/buildings';
import { buildingUpgradeDuration } from '@/lib/buildings';
import { buildTimeCutPct } from '@/lib/buildTimeCut';
import { rockSprite } from '@/config/rocks';
import { hitRockAt } from '@/lib/rockClient';
import { rockKey, useRockStore } from '@/stores/rockStore';

const Tile: React.FC<TileProps> = ({ biome, isOwned, x, y, level, canAfford = false }) => {
	const { game, onTile, drag } = useMapSource();
	// Only primitives are read from the store: a tile re-renders for its own chest, monster or castle level, not for every change of the map
	const buyTile = game((state) => state.buyTile);
	const collectChest = game((state) => state.collectChest);
	const startFight = game((state) => state.startFight);
	// bulk buying: the size the toggle is set to (the region under the pointer is drawn by BulkPreviewLayer)
	const bulk = useBulkTileStore((state) => state.size);
	// string selector: the tile re-renders when its monster appears, changes level or leaves, not on every tick
	const monsterKey = game((state) => {
		const m = monsterAt(state.monsters, x, y);
		return m
			? `${m.id}:${m.type}:${m.level}:${m.lucky ? 1 : 0}:${maxLevelOf(m.spawnLevel, { merchantUpgrades: state.merchantUpgrades, prestige: state.prestige }, m.growCap)}:${m.art ?? ''}`
			: '';
	});
	const [monsterId, monsterType, monsterLevel, monsterLucky, monsterMax, monsterArt] = monsterKey ? monsterKey.split(':') : [];
	// the battle queue: this monster's place in the line (0: not queued) and whether clicks now join the line instead of starting a fight
	const monsterTicket = game((state) => (monsterId ? monsterAt(state.monsters, x, y)?.ticket : undefined));
	const queuePos = useGameStore((state) => (monsterTicket === undefined ? 0 : state.combat.queue.findIndex((q) => q.n === monsterTicket) + 1));
	const lineOpen = useGameStore((state) => !!state.combat.fight || state.combat.queue.length > 0);
	// the pet that walks around the castle (the one the player chose, else the first owned; only the castle tile reads it)
	const petAway = usePetWorkStore((state) => state.away);
	const petId = usePetStore((state) => (biome === 'castle' ? (state.active ?? undefined) : undefined));
	const [isShaking, setIsShaking] = useState(false);
	const [showChestTooltip, setShowChestTooltip] = useState(false);
	const [hovered, setHovered] = useState(false);
	// no stuck tooltip: a scroll, click, Escape, blur or a pointer that is no longer over this tile (a window opened over it, the monster replaced) hides it
	useTipDismiss(
		hovered,
		() => {
			setHovered(false);
			setShowChestTooltip(false);
		},
		(target) => !!target.closest(`#tile-${x}-${y}`),
	);

	// A rock the server put on this tile (never on the map lab, which has no server): the store view is replaced on every click, so the tile redraws for its own rock only
	const rock = useRockStore((state) => (isOwned && !onTile ? state.rocks[rockKey(x, y)] : undefined));

	// the tile the map is pointing out (a Kingdom overview building name was pressed): a pulsing frame for a few seconds
	const found = useViewStore((state) => state.found?.x === x && state.found.y === y);

	// Check if this tile has a chest
	const hasChest = game((state) => isOwned && !!getTile(state.tiles, x, y)?.hasChest);

	// The building on this tile, "id:level" ('' with none, and always '' while the building system is off): only this string is read, so a tile re-renders for its own building
	const buildingKey = game((state) => {
		const t = isOwned ? getTile(state.tiles, x, y) : undefined;
		return t?.building ? `${t.building}:${t.buildingLevel ?? 1}` : '';
	});
	const [buildingId, buildingLevel] = buildingKey ? buildingKey.split(':') : [];
	const building = buildingDef(buildingId);
	// A running upgrade of the building here ("to level 3" = 3) or the first build of an Idol on this empty tile (level 1): the badge shows the level with an up arrow, the first build is drawn faded with its timer
	const upgradeKey = game((state) => {
		const job = isOwned ? (state.buildingUpgrades ?? []).find((u) => u.x === x && u.y === y) : undefined;
		if (!job) return '';
		// the share of the whole timer that is done, for the purple bar under the building (read from the job's own building: a first Idol build has none on the tile yet)
		const def = buildingDef(job.building ?? getTile(state.tiles, x, y)?.building);
		const total = buildingUpgradeDuration(
			job.toLevel - 1,
			state.prestige,
			buildTimeCutPct(state.tiles, state.idolLevels, state.equipment ?? {}, state.paragonSpent),
			def?.kind === 'idol' ? 'idol' : 'building',
		);
		const done = total > 0 ? Math.min(1, Math.max(0, 1 - job.remainingSec / total)) : 0;
		return `${job.toLevel}|${job.building ?? ''}|${castleTimerLabel({ remainingSec: job.remainingSec }) ?? ''}|${done.toFixed(3)}`;
	});
	const [, upgradeBuildingId, upgradeLabel, upgradeDone] = upgradeKey ? upgradeKey.split('|') : [];
	const constructing = !building && upgradeBuildingId ? buildingDef(upgradeBuildingId) : undefined;
	const upgrading = !!upgradeKey && !!building;

	// The map only mounts a tile that is not explored when it touches explored land: it can be bought
	const isAdjacent = !isOwned;

	const castleLevel = game((state) => (biome === 'castle' ? castleLevelOf(state.tiles) : 1));
	// the castle is at its top level: 10, up to 15 with the Castle Expansion (Ember shop)
	const castleAtMax = game((state) => biome === 'castle' && castleLevelOf(state.tiles) >= limitOf('castleMaxLevel', { prestige: state.prestige }));

	// Owned tiles around the castle get gold sparkles: they are inside the castle's range (it grows from castle level 8). A tile
	// farther than the biggest range never reads the castle level.
	const mayBeInRange = isOwned && biome !== 'castle' && Math.max(Math.abs(x - CASTLE_X), Math.abs(y - CASTLE_Y)) <= MAX_CASTLE_RANGE_RADIUS;
	const inRange = game((state) => mayBeInRange && inCastleRange(x, y, castleLevelOf(state.tiles)));

	const handleClick = (e: React.MouseEvent) => {
		// the map lab: a drawing tool already used the press (see Grid); otherwise the lab decides what a click does
		if (drag) return;
		if (onTile) {
			onTile(x, y, 0);
			return;
		}
		// A monster on this tile: a (real) click asks the server to start the fight against it, auto-battle or not; no chest, no gold
		if (isOwned && monsterKey) {
			e.stopPropagation();
			// the click sound is for starting a fight: a click that only joins or leaves the queue is silent (it sounded like a purchase)
			const lineWasOpen = lineOpen;
			if (e.nativeEvent.isTrusted && startFight(Number(monsterId)) && !lineWasOpen) audioManager.playSound('click');
			return;
		}

		// A rock: every click is a hit with the pickaxe (counted here, confirmed by the server in batches); no chest, no gold
		if (isOwned && rock) {
			e.stopPropagation();
			if (e.nativeEvent.isTrusted) hitRockAt(x, y);
			return;
		}

		// Check if this is a chest collection
		if (isOwned && hasChest) {
			const success = collectChest(x, y);
			if (success) {
				audioManager.playSound('click');
				// You could add a special chest collection sound here
			}
			return;
		}

		// Prioritize owned tiles for special interactions
		if (isOwned) {
			// A building: its window (art, lore, output, level, the next level's price and time, Upgrade)
			if (building) {
				audioManager.playSound('click');
				useUiStore.getState().openBuildingModal(x, y);
				return;
			}

			// Castle tile: the upgrade dialog; a castle that cannot be upgraded any further opens the rebirth (Embers) window
			if (biome === 'castle') {
				audioManager.playSound('click');
				if (castleAtMax) useUiStore.getState().toggleRebirth();
				else useWindowStore.getState().openWindow('castle');
				return;
			}

			// For any owned tile, show tooltip
			// toggleTooltip(); // This function is not defined in the provided code
			return;
		}

		if (isAdjacent && !isOwned && bulk > 0 && !onTile && !drag) {
			const bought = useGameStore.getState().buyTileRegion(x, y, bulk);
			useBulkTileStore.getState().setPreview(null);
			if (bought > 0) {
				audioManager.playSound('purchase');
				notify(`Bought ${bought} tiles`);
			} else {
				const quote = bulkQuote(x, y, bulk);
				setIsShaking(true);
				audioManager.playSound('wrong');
				setTimeout(() => setIsShaking(false), 300);
				notify(quote?.missing ? `You need ${missingText(quote.missing)} more for ${quote.count} tiles` : 'Nothing to buy there', 'error');
			}
			return;
		}

		if (isAdjacent && !isOwned) {
			if (canAfford) {
				if (buyTile(x, y)) audioManager.playSound('purchase');
			} else {
				// Only play wrong sound and shake for adjacent unaffordable tiles
				setIsShaking(true);
				audioManager.playSound('wrong');
				setTimeout(() => setIsShaking(false), 300);
			}
		}
	};

	// Right click on an explored tile opens the tile menu (see TileMenu); unexplored tiles fall through to the global menu alone.
	const handleContextMenu = (e: React.MouseEvent) => {
		if (onTile || drag) {
			e.preventDefault();
			onTile?.(x, y, 2);
			return;
		}
		if (!isOwned) return;
		openTileMenu(e, {
			x,
			y,
			biome,
			game,
			monster: monsterKey ? { id: Number(monsterId), type: monsterType as MonsterType } : undefined,
			queuePos,
			lineOpen,
			hasChest,
		});
	};

	return (
		<>
			<div
				id={`tile-${x}-${y}`}
				data-tutorial={!isOwned && isAdjacent ? 'tile-buy' : isOwned && biome === 'castle' ? 'castle' : hasChest ? 'chest' : monsterKey ? 'monster' : undefined}
				data-rock={rock ? rock.tier : undefined}
				className={cn('absolute transition-all duration-200 ease-in-out select-none', {
					'opacity-100': isOwned,
					// the ground itself is drawn by TerrainLayer; a tile is a transparent hit area with its overlays
					'tile-unknown': !isOwned && isAdjacent,
					'tile-owned': isOwned,
					'hover:z-10 cursor-pointer border border-transparent': !isOwned && isAdjacent,
					'hover:border-green-700': !isOwned && isAdjacent && canAfford,
					'hover:border-red-700 cursor-not-allowed': !isOwned && isAdjacent && !canAfford,
					'border-2 border-amber-300': castleAtMax,
					'group hover:z-20': true,
					'opacity-75 border-2 border-red-500': isShaking,
					'cursor-pointer': isOwned && (biome === 'castle' || hasChest || !!monsterKey || !!building),
					'tile-found': found,
					'tile-has-monster': isOwned && !!monsterKey,
					'tile-has-rock': isOwned && !!rock,
					'castle-tile': isOwned && biome === 'castle',
				})}
				style={{
					width: TILE_SIZE,
					height: TILE_SIZE,
					transform: `translate(${x * TILE_SIZE}px, ${y * TILE_SIZE}px)`,
				}}
				onClick={handleClick}
				onContextMenu={handleContextMenu}
				onMouseEnter={() => {
					if (!isOwned && bulk > 0 && !onTile && !drag) useBulkTileStore.getState().setPreview(bulkQuote(x, y, bulk));
					setHovered(true);
					if (hasChest) setShowChestTooltip(true);
				}}
				onMouseLeave={() => {
					if (bulk > 0) useBulkTileStore.getState().setPreview(null);
					setHovered(false);
					setShowChestTooltip(false);
				}}
				role='button'
			>
				<div className='w-full h-full flex items-center justify-center relative'>
					{isOwned && biome === 'castle' && <CastleSprite level={castleLevel} />}
					{!isOwned && isAdjacent && <PixelIcon name='unknown' alt='Unexplored' className='unknown-mark' />}
					{biome === 'castle' && <span className='tile-badge'>{castleLevel}</span>}
					{isOwned && biome === 'castle' && <CastleTimerBadge />}
					{isOwned && biome === 'castle' && petId && !petAway && <PetSprite petId={petId} />}

					{inRange && (
						<span className='range-sparks' aria-hidden>
							{[0, 1].map((k) => {
								const h = (((x * 7 + y * 13 + k * 5) % 11) + 11) % 11; // 0..10, also for negative tiles
								return (
									<i
										key={k}
										className='range-spark'
										style={
											{
												'--x': `${22 + ((h * 9 + k * 31) % 60)}%`,
												'--d': `${-((h * 0.53 + k * 1.7) % 3.6).toFixed(2)}s`,
											} as React.CSSProperties
										}
									/>
								);
							})}
						</span>
					)}

					{building && (
						// eslint-disable-next-line @next/next/no-img-element
						<img
							src={building.art}
							alt={`${building.label}, level ${buildingLevel}`}
							className='absolute pointer-events-none'
							style={{ width: TILE_SIZE * 1.1, bottom: 2, imageRendering: 'pixelated' }}
						/>
					)}
					{building && (
						<span className='tile-badge' title={upgrading ? 'Being upgraded' : undefined}>
							{buildingLevel}
							{upgrading ? '↑' : ''}
						</span>
					)}
					{upgradeKey && (
						<span className='tile-build-bar' aria-hidden title={upgradeLabel ? `${upgradeLabel} left` : undefined}>
							<span className='tile-build-bar-fill' style={{ transform: `scaleX(${upgradeDone})` }} />
						</span>
					)}
					{constructing && (
						<>
							{/* eslint-disable-next-line @next/next/no-img-element */}
							<img
								src={constructing.art}
								alt={`${constructing.label}, under construction`}
								className='absolute pointer-events-none'
								style={{ width: TILE_SIZE * 1.1, bottom: 2, imageRendering: 'pixelated', opacity: 0.35 }}
							/>
							<span className='tile-badge'>1↑</span>
							{upgradeLabel && (
								<span
									className='tile-timer'
									title={`${constructing.label} under construction`}
									aria-label={`${constructing.label} under construction: ${upgradeLabel} left`}
								>
									{upgradeLabel}
								</span>
							)}
						</>
					)}

					{isOwned && monsterKey && (
						<TileMonster
							id={Number(monsterId)}
							type={monsterType as MonsterType}
							level={Number(monsterLevel)}
							max={Number(monsterMax)}
							lucky={monsterLucky === '1'}
							art={monsterArt || undefined}
							queued={queuePos}
						/>
					)}

					{isOwned && rock && (
						<span className='tile-rock' data-tier={rock.tier} data-breaking={rock.breaking}>
							<i className='tile-rock-shadow' />
							{/* eslint-disable-next-line @next/next/no-img-element */}
							<img
								key={rock.chop}
								className={cn('tile-rock-img', rock.chop > 0 && 'chop')}
								src={rockSprite(rock.tier, rock.n)}
								alt={`Mineable rock, ${rock.tier}`}
								draggable={false}
							/>
							{rock.hits > 0 && (
								<span className='tile-rock-bar' aria-hidden>
									<i style={{ transform: `scaleX(${Math.min(1, rock.hits / rock.need)})` }} />
								</span>
							)}
						</span>
					)}

					{/* Bonus treasure chest on the tile */}
					{isOwned && hasChest && biome === 'lake' && (
						<span className='tile-chest-ripple' aria-label='Something glints in the water'>
							<i />
							<i />
							<i />
						</span>
					)}
					{isOwned && hasChest && biome !== 'lake' && (
						<span className='tile-chest-wrap'>
							<span className='tile-chest'>
								<PixelSheet name='chest_map_anim' frames={4} durationMs={1600} alt='Treasure chest' />
							</span>
						</span>
					)}
				</div>
			</div>

			{/* Tooltips live in the map's tooltip layer (above the ambient critters), anchored to this tile */}
			{hovered && (
				<TileTooltip
					biome={biome}
					isOwned={isOwned}
					isAdjacent={isAdjacent}
					x={x}
					y={y}
					level={level}
					hasChest={hasChest}
					rock={rock ? { tier: rock.tier, hits: rock.hits, need: rock.need } : undefined}
					showChestTip={showChestTooltip}
					monster={
						monsterKey ? { id: Number(monsterId), type: monsterType as MonsterType, level: Number(monsterLevel), art: monsterArt || undefined } : undefined
					}
					queued={queuePos}
					lineOpen={lineOpen}
					building={building ? { id: building.id, level: Number(buildingLevel) } : undefined}
				/>
			)}
		</>
	);
};

Tile.displayName = 'Tile';

export default memo(Tile);
