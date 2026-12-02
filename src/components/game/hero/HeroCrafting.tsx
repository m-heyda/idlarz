import React, { useEffect, useMemo, useState } from 'react';
import { Button, HoverTip, Inset, Panel, ProgressBar, SearchInput, Slot } from '../../../../packages/design-system/src/components/primitives';
import { CollapsibleGroup, CraftQueue, PAPER_INK, Slider, type CraftQueueEntry } from '../../../../packages/design-system/src/components/composites';
import { Tooltip, TipLine, TipRows } from '../../../../packages/design-system/src/components/tooltips';
import { ITEM_CATALOG, RARITIES, formatStatValue, statLabel } from '@/catalog';
import { COMPONENTS, RECIPES, RECIPE_BY_ID, type Recipe, type RecipeKind } from '@/catalog/recipes';
import { gearBaseStats, gearItemLevels, gearOdds } from '@/lib/craftGear';
import { craftForge, craftLuckBonus } from '@/utils/game/merchant';
import { craftGroups } from '@/lib/craftCategories';
import {
	craftBlock,
	craftCostFactor,
	craftLevelOf,
	craftLimit,
	craftNeeds,
	craftTimeSec,
	craftXpOf,
	craftXpToNext,
	finishedOf,
	maxCraftable,
	stashKeyOf,
} from '@/lib/crafting';
import { effectiveStats } from '@/lib/effectiveStats';
import { attributesWithGear } from '@/lib/gearAttributes';
import type { LimitContext } from '@/lib/limits';
import { resolveItem } from '@/lib/itemInstance';
import { ENCHANT } from '@/config/crafting';
import { selectQueue, useCraftStore } from '@/stores/craftStore';
import { useGameStore } from '@/stores/gameStore';
import { useUiStore } from '@/stores/uiStore';
import { formatInt, formatTime, parseAmount, tidy } from '@/utils/formatters';
import { componentIconUrl, outputName, recipeIconUrl, resourceIconUrl } from './recipeUi';

const I = PAPER_INK;

/** Crafting XP is small now (`CRAFTING.xpScale`): show up to two decimals below 10, whole numbers above. */
const formatXp = (xp: number): string => (xp >= 10 ? formatInt(xp) : String(Math.round(xp * 100) / 100));

interface Have {
	craftLevel: number;
	resources: Partial<Record<string, number>>;
	stock: Record<string, number>;
	/** What raises the crafting limits (Ember and Gem shop): craft speed and the batch run time */
	limits: LimitContext;
	/** The share of the resources a craft pays now (`craftCostFactor`) */
	costFactor: number;
}

/** What a recipe's kind is called in a tooltip (one thing, capitalised). */
const KIND_NAME: Record<RecipeKind, string> = { component: 'Component', potion: 'Potion', good: 'Trade good', gear: 'Gear', legendary: 'Legendary weapon' };

/** "+4 to 7" style range text of a base stat, or the single value when the range is one number */
const rangeText = (key: string, min: number, max: number): string =>
	min === max ? formatStatValue(key, min) : `${formatStatValue(key, min)} - ${formatStatValue(key, max)}`;

/** The base stats of a gear recipe as rows (the lowest to the highest any base of this slot and grade gives at the item levels it rolls in now). */
const baseStatRows = (recipe: Recipe, craftLevel: number): { label: string; value: string }[] => {
	if (!('gear' in recipe.output)) return [];
	const env = { craftLevel, luck: 0, intelligence: 0 };
	return gearBaseStats(recipe.output.gear, env).map((row) => ({ label: statLabel(row.stat), value: rangeText(row.stat, row.min, row.max) }));
};

/**
 * The hover card of a recipe tile: what the recipe makes, not what it costs (the cost is on the ticket next to the list). A component or a potion says what it is for; a gear recipe gives its item level and base stats;
 * the XP is the last line, or the level it unlocks at.
 */
const RecipeTip: React.FC<{ recipe: Recipe; have: Have }> = ({ recipe, have }) => {
	const locked = have.craftLevel < recipe.unlock;
	const item = 'item' in recipe.output ? ITEM_CATALOG[recipe.output.item] : undefined;
	const description = 'component' in recipe.output ? COMPONENTS[recipe.output.component].description : (item?.description ?? null);
	const gear = 'gear' in recipe.output ? recipe.output.gear : null;
	const levels = gear ? gearItemLevels(gear.grade as never, have.craftLevel) : null;
	const rows = baseStatRows(recipe, have.craftLevel);
	return (
		<Tooltip className='ds-tip-wide' icon={recipeIconUrl(recipe)} title={outputName(recipe)} subtitle={KIND_NAME[recipe.kind]}>
			{locked ? (
				<TipLine tone='red'>Unlocks at crafting level {recipe.unlock}</TipLine>
			) : (
				<>
					{description ? <TipLine>{description}</TipLine> : null}
					{levels ? (
						<TipLine>
							{levels.min === levels.max ? `Item level ${levels.min}` : `Item level ${levels.min}-${levels.max}`} (it grows with your crafting level)
						</TipLine>
					) : null}
					{rows.length ? <TipRows rows={rows} /> : null}
					<TipLine tone='green'>+{formatXp(craftXpOf(recipe, 1))} XP</TipLine>
				</>
			)}
		</Tooltip>
	);
};

/** The odds of a gear craft at the player's Luck, Intelligence and crafting level and the grade's pity counter: the same request the server rolls (src/lib/craftGear.ts). */
const GearOddsPanel: React.FC<{ recipe: Recipe; craftLevel: number }> = ({ recipe, craftLevel }) => {
	const characterStats = useGameStore((state) => state.characterStats);
	const equipment = useGameStore((state) => state.equipment);
	const prestige = useGameStore((state) => state.prestige);
	const merchantUpgrades = useGameStore((state) => state.merchantUpgrades);
	const pity = useCraftStore((state) => state.craft?.pity);
	if (!('gear' in recipe.output)) return null;
	const target = recipe.output.gear;
	const luck = effectiveStats({ characterStats, equipment, prestige, merchantUpgrades }).luck + craftLuckBonus(prestige); // Artisan's Eye counts for crafted gear only
	const intelligence = attributesWithGear(characterStats, equipment).intelligence;
	const odds = gearOdds(target, { craftLevel, luck, intelligence, pity: pity?.[target.grade] ?? 0, forge: craftForge(prestige) });
	const levels = odds.itemLevel.min === odds.itemLevel.max ? `${odds.itemLevel.min}` : `${odds.itemLevel.min}-${odds.itemLevel.max}`;
	const best = odds.rarities[odds.rarities.length - 1];
	const baseRows = baseStatRows(recipe, craftLevel);
	return (
		<div data-slot='gear-odds'>
			<div className='ds-capi'>Odds (Luck {formatInt(Math.round(luck))})</div>
			<div className='ds-odds-rows'>
				{odds.rarities.map((row) => (
					<span key={row.id} className='ds-odds-row'>
						<i style={{ background: RARITIES[row.id as keyof typeof RARITIES]?.color }} />
						{RARITIES[row.id as keyof typeof RARITIES]?.label ?? row.id} {tidy((row.chance * 100).toFixed(row.chance < 0.1 ? 1 : 0))}%
					</span>
				))}
			</div>
			<div className='ds-paper-note'>Item level {levels} (it grows with your crafting level)</div>
			<div
				className='ds-paper-note'
				title='Intelligence leans the quality and affix values of crafted gear towards good rolls. Worn Intelligence gear counts: put it on and let the game sync before you claim.'
			>
				Intelligence {formatInt(Math.round(intelligence))}
				{intelligence > characterStats.intelligence ? ` (+${formatInt(Math.round(intelligence - characterStats.intelligence))} from gear)` : ''}
			</div>
			{baseRows.length > 0 && (
				<div data-slot='gear-base-stats'>
					<div className='ds-paper-note'>Base stats (before affixes, common rarity, middle quality):</div>
					<div className='ds-odds-rows'>
						{baseRows.map((row) => (
							<span key={row.label} className='ds-odds-row'>
								{row.label} {row.value}
							</span>
						))}
					</div>
				</div>
			)}
			<div className='ds-paper-note'>
				Quality leans up +{Math.round(odds.qualityBias * 100)}% (Intelligence)
				{odds.pityMultiplier > 1 && best
					? `, bad luck bonus x${tidy(odds.pityMultiplier.toFixed(2))} on ${RARITIES[best.id as keyof typeof RARITIES]?.label ?? best.id}`
					: ''}
			</div>
			<div className='ds-paper-note'>
				You choose the type and the tier; the piece (a base of that type) and its affixes are random. It goes to your bag, marked Crafted.
			</div>
		</div>
	);
};

/**
 * The enchant craft (IDL-120), under the gear recipes: pick a piece of gear in the bag, then reroll one of its affixes or add one (up to what its rarity carries) for Ichor from the Crafting bag (distilled at the workbench from the Corrupted Core of a Blight Core Siphon). Without Ichor the button says
 * "Needs Ichor: distil it from Corrupted Core" and stays off; the server judges everything again (`applyEnchant`).
 */
const EnchantPanel: React.FC = () => {
	const bag = useGameStore((state) => state.bag);
	const ichor = useCraftStore((state) => state.craft?.stock.ing_ichor ?? 0);
	const busy = useCraftStore((state) => state.busy);
	const enchant = useCraftStore((state) => state.enchant);
	const showToast = useUiStore((state) => state.showToast);
	const [slot, setSlot] = useState(-1);
	const [affix, setAffix] = useState(0);
	const pieces = bag.flatMap((s, index) => {
		const item = s && 'item' in s ? s.item : null;
		const resolved = item ? resolveItem(item) : null;
		return item && resolved && resolved.def.generation !== 'named' ? [{ index, resolved }] : [];
	});
	const chosen = pieces.find((p) => p.index === slot) ?? null;
	const rarity = chosen?.resolved.rarity;
	const canAdd = !!chosen && !!rarity && chosen.resolved.instance.affixes.length < rarity.maxAffixes;
	const note = ichor < ENCHANT.ichor.reroll ? 'Needs Ichor: distil it from Corrupted Core' : null;
	const run = (mode: 'reroll' | 'add') => chosen && void enchant(chosen.index, mode, affix).then(showToast);
	return (
		<div data-slot='enchant'>
			<div className='ds-capi'>Enchant (Ichor {formatInt(ichor)})</div>
			<div className='ds-paper-note'>
				Reroll one affix of a piece in your bag ({ENCHANT.ichor.reroll} Ichor) or add one ({ENCHANT.ichor.add}).
			</div>
			<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', paddingTop: 6 }}>
				<select
					className='ds-paper-input'
					aria-label='Piece to enchant'
					value={slot}
					onChange={(event) => {
						setSlot(Number(event.target.value));
						setAffix(0);
					}}
				>
					<option value={-1}>Choose a piece...</option>
					{pieces.map((p) => (
						<option key={p.index} value={p.index}>
							{p.resolved.name} (item level {p.resolved.instance.level})
						</option>
					))}
				</select>
				{chosen && chosen.resolved.affixes.length > 0 ? (
					<select className='ds-paper-input' aria-label='Affix to reroll' value={affix} onChange={(event) => setAffix(Number(event.target.value))}>
						{chosen.resolved.affixes.map((a, i) => (
							<option key={a.id} value={i}>
								{a.name}: {a.stat} {a.value}
							</option>
						))}
					</select>
				) : null}
			</div>
			<div style={{ display: 'flex', gap: 8, paddingTop: 6 }}>
				<Button disabled={!chosen || busy || ichor < ENCHANT.ichor.reroll || chosen.resolved.affixes.length === 0} onClick={() => run('reroll')}>
					Reroll
				</Button>
				<Button disabled={!chosen || busy || !canAdd || ichor < ENCHANT.ichor.add} onClick={() => run('add')}>
					Add affix
				</Button>
			</div>
			{note ? <div className='ds-paper-note'>{note}</div> : null}
		</div>
	);
};

/** The chosen recipe on the paper ticket: what it makes, what the chosen amount costs, the amount (slider and typed field: 1500, 1.5k, 2M), XP, time, the gear odds, and the Queue / Craft button. */
const RecipeTicket: React.FC<{ recipe: Recipe; have: Have }> = ({ recipe, have }) => {
	const busy = useCraftStore((state) => state.busy);
	const craftItem = useCraftStore((state) => state.craftItem);
	const prestige = useGameStore((state) => state.prestige);
	const slotsFull = useCraftStore(selectQueue).length >= craftLimit('craftQueueSlots', { prestige }) && !!recipe.timeSec;
	const showToast = useUiStore((state) => state.showToast);
	const perCraft = craftTimeSec(recipe, have.limits);
	const max = maxCraftable(recipe, have);
	const [wanted, setWanted] = useState(1);
	const [draft, setDraft] = useState<string | null>(null);
	// the amount keeps its value while the stock changes, but never above what can be made now
	const count = Math.min(wanted, max);
	const locked = have.craftLevel < recipe.unlock;
	const held = have.stock[stashKeyOf(recipe)] ?? 0;
	const description = 'component' in recipe.output ? COMPONENTS[recipe.output.component].description : null;
	const isGear = 'gear' in recipe.output;
	const block = count > 0 ? craftBlock(recipe, count, have) : 'resources';
	const needs = craftNeeds(recipe, Math.max(1, count), have.costFactor);

	return (
		<Panel parchment className='ds-ledger ds-craft-ticket'>
			<div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
				<Slot large icon={recipeIconUrl(recipe)} />
				<div>
					<div className='ds-paper-title'>
						{outputName(recipe)}
						{recipe.output.qty > 1 ? ` x${recipe.output.qty}` : ''}
					</div>
					<div className='ds-paper-sub'>
						{KIND_NAME[recipe.kind]}
						{isGear || 'item' in recipe.output ? ' · goes to your bag' : ` · you hold ${formatInt(held)}`}
					</div>
				</div>
			</div>
			{description ? <p className='ds-paper-text'>{description}</p> : null}

			{locked ? (
				<p className='ds-paper-text' style={{ color: I.red }}>
					Unlocks at crafting level {recipe.unlock}
				</p>
			) : (
				<>
					<div>
						<div className='ds-capi'>Cost{count > 1 ? ` (x${formatInt(count)})` : ''}</div>
						<div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', paddingTop: 6 }}>
							{needs.resources.map((n) => (
								<span key={n.key} className='ds-paper-cost' title={n.key} style={{ color: (have.resources[n.key] ?? 0) >= n.qty ? I.green : I.red }}>
									{/* eslint-disable-next-line @next/next/no-img-element */}
									<img src={resourceIconUrl(n.key)} alt={n.key} />
									{formatInt(n.qty)}
								</span>
							))}
							{needs.components.map((n) => (
								<span key={n.id} className='ds-paper-cost' title={COMPONENTS[n.id].name} style={{ color: (have.stock[n.id] ?? 0) >= n.qty ? I.green : I.red }}>
									{/* eslint-disable-next-line @next/next/no-img-element */}
									<img src={componentIconUrl(n.id)} alt={COMPONENTS[n.id].name} />
									{formatInt(n.qty)} x {COMPONENTS[n.id].name}
								</span>
							))}
						</div>
					</div>
					<div>
						<label className='ds-capi' htmlFor='hero-craft-amount' style={{ display: 'block' }}>
							Amount
						</label>
						<div style={{ paddingTop: 8 }}>
							<Slider
								id='hero-craft-amount'
								tone='paper'
								min={1}
								max={Math.max(1, max)}
								value={Math.max(1, count)}
								disabled={max === 0}
								onChange={(n) => {
									setDraft(null);
									setWanted(n);
								}}
								readout={
									<>
										<input
											className='ds-paper-input'
											inputMode='text'
											value={draft ?? formatInt(count)}
											disabled={max === 0}
											aria-label='Amount to craft (1500, 1.5k, 2M)'
											onFocus={(event) => event.target.select()}
											onChange={(event) => {
												setDraft(event.target.value);
												const parsed = parseAmount(event.target.value);
												if (parsed !== null) setWanted(parsed);
											}}
											onBlur={() => setDraft(null)}
										/>
										<span> / {formatInt(max)}</span>
									</>
								}
							/>
						</div>
					</div>
					<div style={{ display: 'flex', gap: 16, fontSize: 13, flexWrap: 'wrap' }}>
						<span style={{ color: I.green, fontWeight: 600 }}>+{formatXp(craftXpOf(recipe, count))} XP</span>
						{perCraft > 0 ? (
							<span style={{ color: '#5a4326' }}>
								{formatTime(perCraft)} each{count > 1 ? ` · ${formatTime(perCraft * count)} for ${formatInt(count)}` : ''}
							</span>
						) : null}
					</div>
				</>
			)}

			{isGear && !locked ? <GearOddsPanel recipe={recipe} craftLevel={have.craftLevel} /> : null}

			{/* the enchant craft (IDL-120): reroll or add one affix of a piece in the bag, for Ichor */}
			<div data-slot='infuse'>{isGear && !locked ? <EnchantPanel /> : null}</div>

			<Button
				tone='gold'
				style={{ marginTop: 'auto', minHeight: 40 }}
				disabled={locked || !!block || busy || count === 0 || slotsFull}
				aria-label={`${recipe.timeSec ? 'Queue' : 'Craft'} ${count} ${outputName(recipe)}`}
				onClick={() => void craftItem(recipe.id, count).then((text) => showToast(text))}
			>
				{slotsFull ? 'Queue full' : `${recipe.timeSec ? 'Queue' : 'Craft'}${count > 0 ? ` ${formatInt(count)}` : ''}`}
			</Button>
		</Panel>
	);
};

/** The server's clock in ms, ticking once a second (the queue is drawn on it; the server derives the finished count itself). */
const useServerNow = (): number => {
	const offset = useCraftStore((state) => state.clockOffsetMs);
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const id = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(id);
	}, []);
	return now + offset;
};

/** The running batches: progress, Collect for what is finished, Cancel for the rest, Collect all. */
const Queue: React.FC = () => {
	const queue = useCraftStore(selectQueue);
	const busy = useCraftStore((state) => state.busy);
	const claim = useCraftStore((state) => state.claim);
	const cancel = useCraftStore((state) => state.cancel);
	const showToast = useUiStore((state) => state.showToast);
	const now = useServerNow();
	const prestige = useGameStore((state) => state.prestige);
	const gemCraft = useGameStore((state) => state.gemCraft);
	const limits = { prestige, gemCraft };
	const entries: CraftQueueEntry[] = queue.map((entry, slot) => {
		const recipe = RECIPE_BY_ID[entry.recipeId];
		const done = finishedOf(entry, now, limits);
		const left = Math.max(0, (entry.count - done) * entry.timeSec - (now - entry.startedAt) / 1000 + done * entry.timeSec);
		const stalled = done < entry.count && now - entry.startedAt >= craftLimit('craftOfflineHours', limits) * 3_600_000;
		return {
			id: slot,
			name: recipe ? outputName(recipe) : entry.recipeId,
			icon: recipe ? recipeIconUrl(recipe) : componentIconUrl('glass_vial'),
			count: entry.count,
			done,
			status: stalled ? 'waiting for you' : done >= entry.count ? 'done' : formatTime(left),
		};
	});
	const act = (run: () => Promise<string>) => !busy && void run().then((text) => showToast(text));
	return (
		<CraftQueue
			entries={entries}
			slots={craftLimit('craftQueueSlots', limits)}
			onCollect={(id) => act(() => claim(Number(id)))}
			onCancel={(id) => act(() => cancel(Number(id)))}
			onCollectAll={() => act(() => claim('all'))}
			stacked
		/>
	);
};

/** Every recipe the tab shows: the craftable ones and the display-only legendaries. The categories and the search are `lib/craftCategories.ts`. */
const SHOWN: Recipe[] = RECIPES;
const ALL_GROUPS = craftGroups(SHOWN);

/**
 * The left column of the Crafting tab: the crafting level and its XP bar on top, the queue under it (Collect all lights up when something finished), and the blacksmith filling the rest. It stands in for the hero card on this tab, so the recipes
 * and the ticket get the room.
 */
export const CraftingSidebar: React.FC = () => {
	const craft = useCraftStore((state) => state.craft);
	const refresh = useCraftStore((state) => state.refresh);
	useEffect(() => void refresh(), [refresh]);
	const { level, progress } = craftLevelOf(craft?.xp ?? 0);
	const next = craftXpToNext(level);
	return (
		<Panel className='ds-hero-left ds-craft-side'>
			<div className='ds-craft-level'>
				<div className='ds-craft-level-line'>
					<span className='ds-gold-text'>Crafting level {level}</span>
					<span className='ds-dim' style={{ fontSize: 12 }}>
						{Number.isFinite(next) ? `${formatInt(Math.floor(next * progress))} / ${formatInt(next)} XP` : 'MAX'}
					</span>
				</div>
				<ProgressBar
					tone='xp'
					value={Number.isFinite(next) ? Math.floor(next * progress) : 1}
					max={Number.isFinite(next) ? next : 1}
					label={`${Math.floor(progress * 100)}%`}
				/>
			</div>
			<Queue />
			<div className='ds-craft-smith'>
				{/* eslint-disable-next-line @next/next/no-img-element */}
				<img src='/pixel/ui/blacksmith.png' alt='' draggable={false} />
			</div>
		</Panel>
	);
};

/**
 * The Crafting tab of the Hero window (the right side; the level and the queue are in `CraftingSidebar`): the crafting level bar, the queue (Collect all lights up when something finished), a search box and the recipe list in folding categories (Weapons, Armor by slot, Potions, Jewelry by kind, Components, Legendary; see `lib/craftCategories.ts`; each by required level, a locked recipe is dimmed and tagged with the level it needs, hover shows its cost and XP) next to the paper ticket of the chosen recipe.
 * Everything the old Crafting window did: amount by slider or typed text, cost colours, XP and time, gear odds, queue slots, Collect, Cancel.
 */
const HeroCrafting: React.FC<{ initialQuery?: string }> = ({ initialQuery = '' }) => {
	const craft = useCraftStore((state) => state.craft);
	const refresh = useCraftStore((state) => state.refresh);
	const resources = useGameStore((state) => state.resources);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
	const [query, setQuery] = useState(initialQuery);
	useEffect(() => void refresh(), [refresh]);

	const { level } = craftLevelOf(craft?.xp ?? 0);
	const prestige = useGameStore((state) => state.prestige);
	const gemCraft = useGameStore((state) => state.gemCraft);
	const have: Have = useMemo(() => {
		const limits = { prestige, gemCraft };
		return { craftLevel: level, resources, stock: craft?.stock ?? {}, limits, costFactor: craftCostFactor(limits) };
	}, [level, resources, craft?.stock, prestige, gemCraft]);
	const searching = query.trim() !== '';
	const groups = useMemo(() => craftGroups(SHOWN, query), [query]);
	// nothing chosen yet: the first recipe the player can craft now, else the first in the list
	const listed = ALL_GROUPS.flatMap((group) => group.sections.flatMap((section) => section.recipes));
	const selected = SHOWN.find((r) => r.id === selectedId) ?? listed.find((r) => r.unlock <= level) ?? listed[0];
	const toggleKind = (kind: string) =>
		setClosed((before) => {
			const out = new Set(before);
			if (out.has(kind)) out.delete(kind);
			else out.add(kind);
			return out;
		});

	return (
		<div className='ds-craft'>
			<div className='ds-craft-body'>
				<Inset className='ds-craft-list'>
					<SearchInput value={query} onChange={setQuery} placeholder='Search recipes' label='Search recipes' />
					{groups.length === 0 && <p className='ds-craft-sub'>No recipe matches &ldquo;{query.trim()}&rdquo;.</p>}
					{groups.map((group) => (
						<CollapsibleGroup
							key={group.id}
							title={group.label}
							count={group.count}
							open={searching || !closed.has(group.id)}
							onToggle={() => toggleKind(group.id)}
						>
							{group.sections.map((section) => (
								<div key={section.id} className='ds-craft-section'>
									{group.headed && (
										<div className='ds-craft-subhead'>
											{section.label} <span>{section.recipes.length}</span>
										</div>
									)}
									<div className='ds-craft-grid'>
										{section.recipes.map((recipe) => {
											const locked = have.craftLevel < recipe.unlock;
											return (
												<HoverTip key={recipe.id} tip={<RecipeTip recipe={recipe} have={have} />}>
													<Slot
														icon={recipeIconUrl(recipe)}
														locked={locked}
														levelBadge={locked ? recipe.unlock : undefined}
														active={recipe.id === selected.id}
														aria-label={`${outputName(recipe)}${locked ? `, unlocks at crafting level ${recipe.unlock}` : ''}`}
														onClick={() => setSelectedId(recipe.id)}
													/>
												</HoverTip>
											);
										})}
									</div>
								</div>
							))}
						</CollapsibleGroup>
					))}
					<p className='ds-craft-sub'>Crafting level never resets. New recipes unlock as it grows.</p>
				</Inset>
				<RecipeTicket key={selected.id} recipe={selected} have={have} />
			</div>
		</div>
	);
};

export default HeroCrafting;
