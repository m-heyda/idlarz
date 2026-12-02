import { slotlessItemLabel } from '@/lib/itemCategory';
import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ItemTooltip, TipLine } from '../../../../packages/design-system/src/components/tooltips';
import type { TipRow } from '../../../../packages/design-system/src/components/tooltips';
import { toRarity } from '../../../../packages/design-system/src/logic';
import {
	COMBAT_NAMES,
	EQUIPMENT_SLOT_LABEL,
	ITEM_CATALOG,
	RARITIES,
	SETS,
	STAT_CATEGORIES,
	STAT_CATEGORY,
	STAT_KEYS,
	type StatKey,
	formatStat,
	formatStatChange,
	formatStatValue,
	formatStats,
	qualityMultiplier,
	setCounts,
	statLabel,
	weaponDps,
} from '@/catalog';
import { describeEffect, hasEffects } from '@/catalog/buffs';
import { monsterChestTierOf } from '@/catalog/items/chests';
import { itemTierLabel } from '@/catalog/stats';
import { pixelIconSrc } from '@/config/pixelIcons';
import { compareDetailed, primaryKeyOf, type DetailedComparison, type StatRow } from '@/lib/inventory';
import { resolveItem, sellValueOf } from '@/lib/itemInstance';
import { useGameStore } from '@/stores/gameStore';
import type { Equipment, ItemInstance } from '@/types/game';
import { formatCompact, formatNumber } from '@/utils/formatters';
import { sellPayout } from '@/utils/game/merchant';
import { itemIconName, setPieceSlotNote } from '../itemUi';

const slotName = (slot: string): string => (slot === 'ring' ? 'Ring' : ((EQUIPMENT_SLOT_LABEL as Record<string, string>)[slot] ?? slot));

interface TipProps {
	/** A piece of gear (an instance) ... */
	item?: ItemInstance;
	/** ... or a consumable by its catalog id */
	itemId?: string;
	/** The comparison with the piece worn in this item's slot (the hovered bag item) */
	comparison?: DetailedComparison | null;
	/** Marks the card of the piece currently worn */
	wornLabel?: boolean;
	/** On the merchant's shelf: the card says what it costs */
	buyPrice?: number;
	hints?: 'bag' | 'merchant';
	/** The band over the card: Equipped (the worn piece) or Comparing (the hovered one next to it) */
	banner?: 'equipped' | 'comparing';
	/** The heading of the changes list: "Difference", or "Difference: replacing Ring 2" for a ring (IDL-343) */
	compareLabel?: string;
	/** A ring card: the hint line says Ctrl compares with the other ring */
	ringHint?: boolean;
	/** Two cards side by side: no flavour or lore, to keep them short */
	compact?: boolean;
	/** The set already drawn on the card next to this one, so it is not drawn twice */
	shownSet?: string;
}

/**
 * One item card drawn by the design system's `ItemTooltip` from the game's own data: the same lines the game's card always had (kind line, item level and quality, the headline stat with its change, attack speed and DPS, stats by
 * colour group, the Difference list (gains left, losses right), set block (progress, the missing pieces, one row per bonus), effects, Drink button, flavour and lore, price, key hints), only drawn in the new style. Nothing is written twice: an affix colours its own stat row blue and names itself in brackets after the stat (a line of
 * its own only when its stat has no row), the "Difference" list is the one list of changes (the whole character, set bonuses included), and a set the swap changes shows it in the set block itself ("8 → 9/13", the switched tiers marked).
 */
const GameItemCard: React.FC<TipProps> = ({ item, itemId, comparison, wornLabel, buyPrice, hints, banner, compareLabel, ringHint, compact, shownSet }) => {
	const equipment = useGameStore((state) => state.equipment);
	// what the merchant really pays: the same inputs a sale uses (Haggler, Idols, the Lighthouse)
	const sellCtx = useGameStore(
		useShallow((state) => ({ merchantUpgrades: state.merchantUpgrades, prestige: state.prestige, tiles: state.tiles, idolLevels: state.idolLevels })),
	);
	const fighting = useGameStore((state) => !!state.combat.fight);
	const resolved = item ? resolveItem(item) : null;
	const def = resolved?.def ?? (itemId ? ITEM_CATALOG[itemId] : undefined);
	if (!def) return null;
	const stats = resolved?.stats ?? def.stats ?? {};
	const rarity = RARITIES[(resolved?.instance.rarity ?? def.rarity) as keyof typeof RARITIES];
	const baseSell = item ? sellValueOf(item) : def.sellValue;
	const sellPrice = sellPayout(baseSell, 1, sellCtx);

	const slotLabel = def.slot ? slotName(def.slot) : slotlessItemLabel(def);
	// With a comparison the set block previews the swap, so the hovered piece already counts as worn
	const shown: Equipment = comparison ? comparison.after : equipment;
	const equippedIds = Object.values(shown).map((worn) => worn?.base);
	const set = def.set ? SETS[def.set] : undefined;
	const setCount = set ? (setCounts(shown)[set.id] ?? 0) : 0;
	const emptySlot = !!comparison && !comparison.equipped;
	const withDiff = !!comparison && !emptySlot;
	const tierChanges = comparison ? comparison.setChanges.filter((change) => change.gained.length || change.lost.length) : [];
	const ownChange = tierChanges.find((change) => change.setId === set?.id) ?? comparison?.setChanges.find((change) => change.setId === set?.id);
	const otherChanges = tierChanges.filter((change) => change.setId !== set?.id);

	const primaryKey = primaryKeyOf({ kind: def.kind, stats });
	const rows: StatRow[] = comparison
		? comparison.rows.filter((row) => row.status !== 'lost' && row.key !== primaryKey)
		: STAT_KEYS.filter((key) => stats[key] && key !== primaryKey).map((key) => ({ key, was: 0, now: stats[key]!, delta: 0, status: 'same' as const }));
	const swing = comparison?.swing;

	// a legendary's perks have their own gold block, so the stat groups show only what is left without them (the Difference list keeps the full change)
	const perkValues = (resolved?.perks ?? {}) as Partial<Record<StatKey, number>>;
	const groupRows = rows.map((row) => ({ ...row, now: Math.round((row.now - (perkValues[row.key] ?? 0)) * 100) / 100 })).filter((row) => row.now > 0);

	// an affix is named on the row of its stat instead of repeating the number on a line below
	const affixNames: Partial<Record<StatKey, string[]>> = {};
	for (const affix of resolved?.affixes ?? []) (affixNames[affix.stat as StatKey] ??= []).push(affix.name);

	const groups = STAT_CATEGORIES.flatMap((category) => {
		const catRows = groupRows.filter((row) => STAT_CATEGORY[row.key] === category.id);
		if (catRows.length === 0) return [];
		const tipRows: TipRow[] = catRows.map((row) => {
			const names = affixNames[row.key];
			return {
				label: statLabel(row.key),
				note: names ? `(${names.join(', ')})` : undefined,
				tone: names ? ('blue' as const) : undefined,
				value: `+${formatStatValue(row.key, row.now)}`,
			};
		});
		return [{ heading: category.label, rows: tipRows }];
	});
	// only the affixes with no stat row to sit on (the headline stat's own affix)
	const affixes = (resolved?.affixes ?? [])
		.filter((affix) => !groupRows.some((row) => row.key === affix.stat))
		.map((affix) => ({ text: formatStat(affix.stat as StatKey, affix.value), name: affix.name }));
	// a legendary's fixed perks (IDL-143) in their own gold block under the affixes (IDL-147)
	const perks = Object.entries(resolved?.perks ?? {}).map(([stat, value]) => ({ text: formatStat(stat as StatKey, value as number) }));

	// what changes for the whole character, one line each: green for a gain, red for a loss. An empty slot lists it only when a set changes (otherwise it is the item's own stats again)
	const gain = (n: number) => (n > 0 ? ('green' as const) : ('red' as const));
	const swingRow = (label: string, delta: number): TipRow[] =>
		delta ? [{ label, value: `${delta > 0 ? '+' : '-'}${formatCompact(Math.abs(delta), 2)}`, tone: gain(delta) }] : [];
	const differences: TipRow[] =
		!comparison || (!withDiff && tierChanges.length === 0)
			? []
			: [
					...swingRow(COMBAT_NAMES.attackSpeed, swing?.speed.delta ?? 0),
					...swingRow(COMBAT_NAMES.dps, swing?.dps.delta ?? 0),
					...STAT_KEYS.filter((key) => comparison.net[key]).map((key) => ({
						label: statLabel(key),
						value: formatStatChange(key, comparison.net[key]!),
						tone: gain(comparison.net[key]!),
					})),
				]
					// gains first, then losses (a stable sort keeps the stat order inside each group), IDL-340
					.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'green' ? -1 : 1));

	const effectRows: TipRow[] = (def.effects ?? []).map((effect) => ({ label: describeEffect(effect), value: '', tone: 'green' as const }));
	const hintText: { key: string; text: string }[] =
		hints === 'bag'
			? [
					...(item
						? [{ key: 'Dbl-click', text: 'equip' }]
						: monsterChestTierOf(def.id)
							? [{ key: 'Dbl-click', text: 'open' }]
							: hasEffects(def)
								? [{ key: 'Dbl-click', text: 'drink' }]
								: []),
					...(fighting ? [] : [{ key: 'Shift', text: '+click sell' }]),
				]
			: hints === 'merchant' && !fighting
				? [
						{ key: 'Click', text: 'sell one' },
						{ key: 'Shift', text: '+click sell all' },
					]
				: [];

	if (ringHint) hintText.push({ key: 'Ctrl', text: 'compare with other slot' });
	const showHints = buyPrice === undefined && !wornLabel;

	return (
		<ItemTooltip
			rarity={toRarity(String(resolved?.instance.rarity ?? def.rarity ?? 'common'))}
			icon={pixelIconSrc(itemIconName(def))}
			name={resolved?.name ?? def.name}
			type={`${rarity?.label ?? ''}${def.weaponType ? ` ${def.weaponType}` : ''} · ${slotLabel}`}
			levelLine={
				resolved
					? `Tier ${itemTierLabel(resolved.instance.level)} · Item Level ${formatCompact(resolved.instance.level)} · Quality ${Math.round(qualityMultiplier(resolved.instance.quality) * 100)}%${resolved.instance.crafted ? ' · Crafted' : ''}`
					: undefined
			}
			banner={banner ? { text: banner === 'equipped' ? 'Equipped' : 'Comparing', tone: banner } : undefined}
			primary={primaryKey ? { label: statLabel(primaryKey), value: formatCompact(stats[primaryKey] ?? 0, 2), diff: undefined } : undefined}
			speed={
				def.kind === 'weapon' && def.attackSpeed
					? [
							{ label: COMBAT_NAMES.attackSpeed, value: String(def.attackSpeed), diff: undefined },
							{
								label: COMBAT_NAMES.dps,
								value: formatCompact(weaponDps({ stats, attackSpeed: def.attackSpeed }), 2),
								diff: undefined,
							},
						]
					: undefined
			}
			rows={[...(emptySlot ? [{ label: `Empty ${EQUIPMENT_SLOT_LABEL[comparison!.slot]} slot`, value: '', tone: 'muted' as const }] : []), ...effectRows]}
			groups={groups}
			affixes={affixes}
			perks={perks}
			extra={
				// the sets of other pieces the swap touches; this item's own set says it in its block
				otherChanges.length > 0
					? otherChanges.map((change) => (
							<TipLine key={change.setId} tone={change.to > change.from ? 'green' : 'red'}>
								{change.label} {change.from} → {change.to}/{change.size}
								{[...change.gained.map((tier) => ` · +(${tier.count})`), ...change.lost.map((tier) => ` · −(${tier.count})`)].join('')}
							</TipLine>
						))
					: undefined
			}
			set={
				set && set.id !== shownSet
					? {
							title: `${set.label} (${ownChange ? `${ownChange.from} → ` : ''}${setCount}/${set.size})`,
							pieces: set.pieces.map((id) => ({
								name: ITEM_CATALOG[id].slot ? setPieceSlotNote(slotName(ITEM_CATALOG[id].slot), ITEM_CATALOG[id].slot) : ITEM_CATALOG[id].name,
								worn: equippedIds.includes(id),
							})),
							bonuses: Object.entries(set.bonuses).map(([count, bonus]) => ({
								count: Number(count),
								text: formatStats(bonus),
								active: setCount >= Number(count),
								change: ownChange?.gained.some((tier) => tier.count === Number(count))
									? ('gained' as const)
									: ownChange?.lost.some((tier) => tier.count === Number(count))
										? ('lost' as const)
										: undefined,
							})),
						}
					: undefined
			}
			compare={differences.length > 0 ? differences : undefined}
			compareWith={compareLabel ?? 'Difference'}
			flavor={compact ? undefined : def.description}
			lore={compact ? undefined : def.lore}
			hints={showHints && hintText.length > 1 ? hintText : undefined}
			footer={[
				`${buyPrice !== undefined ? 'Costs' : 'Sells for'} ${formatNumber(buyPrice ?? sellPrice)} gold${buyPrice === undefined && sellPrice !== baseSell ? ` (base ${formatNumber(baseSell)})` : ''}`,
				// a single action sits on the price row, at the right
				showHints && hintText.length === 1 ? (
					<>
						<span className='ds-kbd'>{hintText[0].key}</span>
						{hintText[0].text}
					</>
				) : (
					''
				),
			]}
		/>
	);
};

/**
 * The hover card of an item. With `compare` (the bag) and a piece worn in the same slot it becomes two cards side by side: the hovered one with every number set against the worn piece, and the worn piece marked Equipped.
 */
export const GameItemTip: React.FC<Omit<TipProps, 'comparison' | 'wornLabel'> & { compare?: boolean }> = ({ compare, ...rest }) => {
	const equipment = useGameStore((state) => state.equipment);
	// a ring can replace either worn ring: the card compares with the first free (else the first) ring slot, and holding Ctrl compares with the other one (IDL-343)
	const [ctrl, setCtrl] = React.useState(false);
	React.useEffect(() => {
		const sync = (event: KeyboardEvent) => setCtrl(event.ctrlKey);
		const off = () => setCtrl(false);
		window.addEventListener('keydown', sync);
		window.addEventListener('keyup', sync);
		window.addEventListener('blur', off);
		return () => {
			window.removeEventListener('keydown', sync);
			window.removeEventListener('keyup', sync);
			window.removeEventListener('blur', off);
		};
	}, []);
	const isRing = !!rest.item && ITEM_CATALOG[rest.item.base]?.slot === 'ring';
	const first = compare && rest.item ? compareDetailed(rest.item, equipment) : null;
	const other = first?.slot === 'ring1' ? 'ring2' : 'ring1';
	const comparison = isRing && ctrl && first && rest.item ? compareDetailed(rest.item, equipment, other) : first;
	const ringLabel = isRing && comparison ? `Difference: replacing Ring ${comparison.slot === 'ring1' ? 1 : 2}` : undefined;
	return (
		<div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
			<GameItemCard
				{...rest}
				comparison={comparison}
				banner={comparison?.equipped ? 'comparing' : undefined}
				compareLabel={ringLabel}
				ringHint={isRing && !!comparison}
				compact={!!comparison?.equipped}
			/>
			{comparison?.equipped ? (
				<GameItemCard item={comparison.equipped} wornLabel banner='equipped' compact shownSet={rest.item ? ITEM_CATALOG[rest.item.base]?.set : undefined} />
			) : null}
		</div>
	);
};

export default GameItemTip;
