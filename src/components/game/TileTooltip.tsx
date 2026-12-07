import { buildingDef } from '@/catalog/buildings';
import { BIOMES } from '@/config/biomes';
import { biomeBonus, buildingOutput, ownedOfBiome } from '@/lib/buildings';
import { RESOURCES, resourceRarity } from '@/catalog';
import { resourceIconUrl } from './hero/recipeUi';
import { BuildingTooltip, ChestTooltip, MonsterTooltip, TipLine, Tooltip } from '../../../packages/design-system/src/components/tooltips';
import { BiomeTooltip } from './BiomeTooltip';
import { limitOf } from '@/lib/limits';
import { idolDef } from '@/catalog/idols';
import { idolValueText } from '@/lib/idolEconomy';
import React from 'react';
import { createPortal } from 'react-dom';
import { type BiomeType, type MonsterType, type Resources } from '@/types/game';
import { TILE_SIZE } from '@/config/biomes';
import { MONSTERS } from '@/config/combatConfig';
import { MONSTER_CATALOG, monsterSpriteUrl } from '@/catalog/monsters';
import { formatCompact, formatNumber } from '@/utils/formatters';
import { growthSecondsLeft, isBoss, maxLevelOf, monsterStats } from '@/lib/monsters';
import { useBestiaryStore, useIsDiscovered } from '@/stores/bestiaryStore';
import { useMapSource } from './mapSource';
import { ROCK_TIERS, rockSprite, type RockTier } from '@/config/rocks';
import { useMapTipLayer } from './MapTipLayer';
import MapTip from './MapTip';
import { TileStatus } from './TileStatus';

/** Hover card of a monster, the design system's MonsterTooltip with the game's numbers: level, HP and attack, kills, growth, boss traits and the call to fight. Reads the age at render time. */
const MonsterTip: React.FC<{ id: number; type: MonsterType; level: number; art?: string; queued: number; lineOpen: boolean }> = ({
	id,
	type,
	level,
	art,
	queued,
	lineOpen,
}) => {
	const state = useMapSource().game.getState();
	// the server's count of this type's kills (the bestiary store; a tip only shows for a type the player has met, so 0 reads as "none yet")
	const kills = useBestiaryStore((s) => s.kills[type] ?? 0);
	const entry = MONSTER_CATALOG.find((m) => m.id === (art ?? type));
	const wip = art ? entry : undefined;
	const place = 'map-tip map-tip-up map-tip-in absolute bottom-full mb-1 left-1/2 -translate-x-1/2 w-max';
	const icon = entry ? monsterSpriteUrl(entry) : '';
	const biomeLabel = entry ? (BIOMES[entry.biomes[0] as keyof typeof BIOMES]?.label ?? '') : '';
	if (wip) {
		return (
			<MapTip className={place}>
				<MonsterTooltip
					icon={icon}
					name={wip.label}
					subtitle={`Lv ${formatCompact(level)}${biomeLabel ? ` · ${biomeLabel}` : ''}`}
					hp=''
					rows={[]}
					boss={wip.grade === 'boss'}
					wip
				/>
			</MapTip>
		);
	}
	const monster = state.monsters.find((m) => m.id === id);
	const growthOpts = { merchantUpgrades: state.merchantUpgrades, prestige: state.prestige };
	const nextLevel = monster ? growthSecondsLeft(monster, growthOpts) : null;
	const stats = monsterStats(type, level);
	const boss = isBoss(type);
	const maxLevel = monster ? maxLevelOf(monster.spawnLevel, growthOpts, monster.growCap) : null;
	const growing = nextLevel !== null;
	// the header carries the growth: "Lv 14/18 ↑" while it still grows, a green "Lv 15" once fully grown (no second "Level x of y" line below)
	const levelText = (
		<span className={growing ? undefined : 'ds-tip-grown'}>
			Lv {formatCompact(level)}
			{growing && maxLevel !== null ? `/${formatCompact(maxLevel)} ↑` : ''}
		</span>
	);
	const growth = growing ? `Grows in ${Math.max(1, Math.ceil(nextLevel / 60))} min` : undefined;
	const perSecond = (value: number) => `${formatCompact(Math.round(value * 100) / 100)}/s`;
	const rows = [
		{ label: 'Damage', value: `${formatCompact(stats.attack)} / hit` },
		{ label: 'Attack speed', value: perSecond(stats.attackSpeed) },
		{ label: 'DPS', value: formatCompact(Math.round(stats.attack * stats.attackSpeed * 10) / 10) },
		{ label: 'Armor', value: formatCompact(stats.armor) },
		...(stats.critChance > 0 ? [{ label: 'Crit', value: `${stats.critChance}% x${stats.critMult}` }] : []),
		...(stats.stunResist > 0 ? [{ label: 'Stun resist', value: `${stats.stunResist}%` }] : []),
		// a boss has to be beaten in time: the limit is a stat of its own
		...(boss && MONSTERS[type].timeLimitSec ? [{ label: 'Time limit', value: `${MONSTERS[type].timeLimitSec} s` }] : []),
	];
	return (
		<MapTip className={place}>
			<MonsterTooltip
				icon={icon}
				name={MONSTERS[type].label}
				subtitle={
					<>
						{levelText} · {boss ? 'Boss' : biomeLabel || 'Monster'}
					</>
				}
				hp={`${formatCompact(stats.maxHp)} HP`}
				rows={rows}
				boss={boss}
				lucky={!!monster?.lucky}
				defeated={kills}
				growth={growth}
				cta={queued > 0 ? `In the queue (${queued}) - click to leave it` : lineOpen ? 'Click to add to the queue' : 'Click to fight'}
			/>
		</MapTip>
	);
};

/** The tooltip of a tile with a building: the design system's BuildingTooltip (output per hour now, the next level's output, cost and time, the biome bonus, an Idol's text) with the tile's own lines under it. */
const BuildingTile: React.FC<{ id: string; level: number; tile: React.ReactNode }> = ({ id, level, tile }) => {
	const def = buildingDef(id);
	const idol = idolDef(id);
	const { game } = useMapSource();
	const tiles = game((state) => state.tiles);
	const prestige = game((state) => state.prestige);
	if (!def) return null;
	const growthOpts = { prestige };
	const owned = ownedOfBiome(tiles, def.biome);
	const biomeLabel = BIOMES[def.biome]?.label ?? def.biome;
	const output = idol ? null : buildingOutput(def, level, owned);
	const top = def.kind === 'idol' ? limitOf('idolMaxLevel', growthOpts) : limitOf('buildingMaxLevel', growthOpts);
	const atTop = level >= top;
	const hourly = (o: Partial<Resources>) => Object.entries(o).filter(([, amount]) => (amount ?? 0) > 0) as [keyof Resources, number][];
	const rows = output
		? hourly(output).map(([key, amount]) => ({
				label: RESOURCES[key].label,
				icon: resourceIconUrl(key),
				tier: resourceRarity(key),
				value: `+${formatNumber(amount * 3600)}/h`,
			}))
		: [];
	let next: { label: string; value: string; tone?: 'green' | 'red' | 'amber' }[] | undefined;
	if (!atTop) {
		const after = idol ? null : buildingOutput(def, level + 1, owned);
		next = [
			...(after
				? hourly(after).map(([key, amount]) => ({
						label: RESOURCES[key].label,
						icon: resourceIconUrl(key),
						tier: resourceRarity(key),
						value: `+${formatNumber((output?.[key] ?? 0) * 3600)} → +${formatNumber(amount * 3600)}/h`,
						tone: 'green' as const,
					}))
				: []),
			...(idol ? [{ label: 'Gives', value: idolValueText(idol, level + 1) }] : []),
		];
	}
	return (
		<BuildingTooltip
			icon={def.art}
			name={def.label}
			subtitle={`Level ${level} of ${top} · ${biomeLabel}`}
			rows={rows}
			nextLevel={atTop ? undefined : level + 1}
			next={next}
			tileExtra={tile}
			biomeBonus={output ? `${biomeLabel} bonus: +${Math.round(biomeBonus(def.biome, owned) * 100)} % (${owned} tile${owned === 1 ? '' : 's'})` : undefined}
			idolText={idol ? `${idolValueText(idol, level)}${idol.applied ? '' : ' (coming soon: not applied yet)'}` : undefined}
			rebirthNote={idol ? `Its level is kept when you rebirth; rebuild it free on any ${idol.biome} tile.` : undefined}
			cta='Click to open and upgrade'
		/>
	);
};

export interface TileTooltipProps {
	biome: BiomeType;
	isOwned: boolean;
	isAdjacent: boolean;
	x: number;
	y: number;
	level?: number;
	hasChest: boolean;
	/** A mineable rock on the tile: its tier and the clicks it has taken of the clicks it needs */
	rock?: { tier: RockTier; hits: number; need: number };
	/** The chest line shows only while the pointer is on the tile itself */
	showChestTip: boolean;
	/** The monster on the tile, as the parts of the tile's monster key; undefined: none */
	monster?: { id: number; type: MonsterType; level: number; art?: string };
	queued: number;
	lineOpen: boolean;
	/** The building standing on the tile (catalog id) and its level */
	building?: { id: string; level: number };
}

/**
 * The tile's tooltips, mounted only while the pointer is on the tile. They live in the map's tooltip layer (above the ambient
 * critters), anchored to the tile, so nothing here costs a tile that is not hovered.
 */
const TileTooltip: React.FC<TileTooltipProps> = ({
	biome,
	isOwned,
	isAdjacent,
	x,
	y,
	level,
	hasChest,
	rock,
	showChestTip,
	monster,
	queued,
	lineOpen,
	building,
}) => {
	const tipLayer = useMapTipLayer();
	const discovered = useIsDiscovered(monster?.type ?? '');
	if (!tipLayer || !(isOwned || isAdjacent)) return null;
	// a monster the player has not fought yet gets no tooltip at all (not even the biome card): it is a "?" until the first fight
	const tipMonster = monster && (monster.art || discovered) ? monster : undefined;
	return createPortal(
		<div className='absolute' style={{ left: x * TILE_SIZE, top: y * TILE_SIZE, width: TILE_SIZE, height: TILE_SIZE }}>
			{isOwned && monster && !tipMonster && (
				<MapTip className='map-tip map-tip-up map-tip-in absolute bottom-full mb-1 left-1/2 -translate-x-1/2 w-max'>
					<Tooltip title='Unknown creature' subtitle='Not discovered yet' className='ds-tip-compact'>
						<TipLine>Something is lurking here. Fight it once to find out what it is.</TipLine>
						<TipLine tone='gold'>Click to fight</TipLine>
					</Tooltip>
				</MapTip>
			)}
			{isOwned && tipMonster && monster && (
				<MonsterTip id={monster.id} type={monster.type} level={monster.level} art={monster.art} queued={queued} lineOpen={lineOpen} />
			)}
			{isOwned && hasChest && showChestTip && (
				<MapTip className='map-tip map-tip-up map-tip-in absolute bottom-full mb-1 left-1/2 -translate-x-1/2 w-max'>
					<ChestTooltip
						icon='/pixel/ui/treasure_chest.png'
						subtitle={biome === 'lake' ? 'Something glints in the water' : 'Opens with a click'}
						cta={biome === 'lake' ? 'Click to open' : undefined}
					/>
				</MapTip>
			)}
			{isOwned && rock && (
				<MapTip className='map-tip map-tip-up map-tip-in absolute bottom-full mb-1 left-1/2 -translate-x-1/2 w-max'>
					<Tooltip
						rarity={rock.tier}
						icon={rockSprite(rock.tier, 0)}
						title={ROCK_TIERS[rock.tier].label}
						subtitle={`${rock.tier[0].toUpperCase()}${rock.tier.slice(1)} rock`}
						className='ds-tip-compact'
					>
						<TipLine>
							{formatNumber(Math.max(0, rock.need - rock.hits))} of {formatNumber(rock.need)} clicks left
						</TipLine>
						<TipLine tone='gold'>Click to mine</TipLine>
					</Tooltip>
				</MapTip>
			)}
			{/* a monster has its own tooltip: the biome card would only cover it */}
			{!(isOwned && monster) && !(isOwned && rock) && (
				<MapTip className='map-tip map-tip-in absolute -bottom-2 left-1/2 transform -translate-x-1/2 translate-y-full w-max'>
					{isOwned && building ? (
						<BuildingTile id={building.id} level={building.level} tile={<BiomeTooltip biome={biome} level={level} x={x} y={y} />} />
					) : (
						<TileStatus biome={biome} isOwned={isOwned} isAdjacent={isAdjacent} level={level} x={x} y={y} />
					)}
				</MapTip>
			)}
		</div>,
		tipLayer,
	);
};

export default TileTooltip;
