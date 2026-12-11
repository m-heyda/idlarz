import type { BonusTable, ItemLevelDef, LootProfile, RollsDef, SourceLevelDef } from '@/catalog/lootConfig';
import type { RarityDef } from '@/catalog/rarity';
import { gradeOfItem, type Grade } from '@/catalog/items/grades';
import { MAX_ITEM_LEVEL, clampItemLevel } from '@/catalog/stats';
import { affixFits } from '@/lib/itemInstance';
import { LUCK } from '@/config/spawns';
import { dropChanceMultiplier, rarityLuckMultiplier } from '@/lib/luck';
import { randomInt, weightedPick, type Rng } from '@/lib/rng';
import type { Drop, ItemDef, ItemInstance } from '@/types/game';
import { LOOT_DATA, type LootData } from './data';
import { eligibleCandidates, type Candidate } from './pools';

// The one loot pipeline (@category Loot). Every source (monster, boss, chest) goes through it:
//   profile -> roll count -> source level -> item level -> eligible items -> rarity -> item -> instance (+ bonus tables)
// Quantity, rarity, level and eligibility are separate steps; nothing here names a rarity, an item or a monster.

export type LootDrop = Drop;

export interface LootRequest {
	sourceId: string;
	/** The monster's level (sets the item level of what it drops and the per-level chances); omitted for a chest or the shelf */
	level?: number;
	/** The world level: castle level, 1-10 */
	castleLevel?: number;
	/** No item rolled for this request gets a higher item level than this (the merchant's shelf is held to the player's gear) */
	maxItemLevel?: number;
	/** No gear rolled for this request is of a higher ladder grade (the merchant never sells above the best grade the player wears) */
	maxGrade?: Grade;
	/** Base item ids the player already has (bag + worn), for tables that prefer missing pieces or never hand out a duplicate (`noDuplicates`) */
	owned?: readonly string[];
	/** The account has never been given a legendary and the hero is high enough (`LEGENDARY_FIRST`): tables with `firstGuaranteed` always trigger */
	firstLegendary?: boolean;
	/** Bad-luck counters from the save, by `profile:table` */
	pity?: Readonly<Record<string, number>>;
	/** The player's Luck: raises the chance of the general gear roll and moves the rarity odds toward rare and better (src/lib/luck.ts) */
	luck?: number;
	/** Percent more chance on the general gear roll (Bestiary mastery against the monster); 0 or absent changes nothing */
	dropChancePct?: number;
	/** Percent more weight for the rarities Luck favours (the Paragon Epic find upgrade, relative, on top of Luck); 0 or absent changes nothing */
	epicFindPct?: number;
	/** Extra guaranteed rolls on the general pool (a lucky monster) */
	extraGearRolls?: number;
	/** Only items of this slot are eligible (a crafting recipe picks the slot, not the item) */
	slot?: ItemDef['slot'];
	/** Only weapons of this type are eligible (a crafting recipe for swords makes swords: a club never rolls a wand's spell power) */
	weaponType?: ItemDef['weaponType'];
	/** Only items of exactly this grade are eligible (a crafting recipe makes its own grade: the open window of the top live grade would otherwise let G6 pieces into a G7 craft) */
	grade?: Grade;
	/** No item rolled for this request gets a lower item level than this (a crafting recipe stays inside its grade's window) */
	minItemLevel?: number;
	/** Only these rarities are rolled (a crafted piece takes the rarities of its grade, so the top live grade, which is open to every rarity for drops, still crafts as its own grade) */
	onlyRarities?: readonly string[];
	/** No rarity above this one is rolled (the crafting level's rarity ceiling) */
	maxRarity?: string;
	/** Multiplier on a rarity's weight, 0 takes it out (the Ember shop's Clean Forge and Masterwork, crafting only) */
	rarityScale?: Readonly<Record<string, number>>;
	/** 0 and up: rolls toward the top of the quality and of every affix magnitude (Intelligence, crafting only). 0 changes nothing, not even the random numbers drawn. */
	qualityBias?: number;
	/** Multiplies the weight of one rarity (a crafting pity counter makes the tier's best rarity likelier) */
	rarityBoost?: { rarity: string; multiplier: number };
}

/** Why one roll gave what it gave (dev tools, the simulator, bug reports). */
export interface RollTrace {
	table: string;
	sourceId: string;
	profileId: string;
	sourceLevel: number;
	itemLevel: number;
	poolId: string;
	/** Eligible items per rarity (rolled mode) or in total (fixed mode, key `all`) */
	eligible: Record<string, number>;
	/** The rarity chances actually used, normalised to 1 */
	rarityChances: Record<string, number>;
	rarity?: string;
	itemId?: string;
	quality?: number;
	affixes?: string[];
	note?: string;
}

export interface LootResult {
	drops: LootDrop[];
	sourceLevel: number;
	/** The pity counters after this kill (the same object shape the request took) */
	pity: Record<string, number>;
	trace: RollTrace[];
	/** Configuration problems met while rolling (an empty pool...). Never silently substituted. */
	warnings: string[];
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/**
 * A 0-100 roll that leans toward the top with `bias` (0 is the plain uniform roll with the same single draw, so nothing else shifts). Used for the quality and the affix magnitudes of crafted gear (Intelligence).
 *
 * @category Loot/Pipeline
 * @order 8
 * @formula
 * roll = floor(101 x u ^ (1 / (1 + bias)))        u uniform in [0, 1); bias 0 is a plain 0-100 roll, bias 1 has a mean of 67
 */
export const rollLeaning = (rng: Rng, bias = 0): number =>
	bias > 0 ? Math.min(100, Math.floor(101 * Math.pow(rng(), 1 / (1 + bias)))) : randomInt(rng, 0, 100);

/**
 * The level of a chest or shelf: its base plus steps for the world (castle) level. Never the player's level.
 *
 * @category Loot/Pipeline
 * @order 3
 * @formula
 * source level = clamp(base + perCastleLevel x (castle level - 1), 1..100)
 */
export const resolveSourceLevel = (level: SourceLevelDef, castleLevel = 1): number =>
	clampItemLevel(level.base + level.perCastleLevel * (Math.max(1, castleLevel) - 1));

/**
 * Rolls the item level around the source level, inside the profile's bounds.
 *
 * @category Loot/Pipeline
 * @order 4
 * @formula
 * item level = clamp(randomInt(source level + offset - variance, source level + offset + variance), min, max)
 */
export const rollItemLevel = (
	sourceLevel: number,
	def: Pick<ItemLevelDef, 'offset' | 'variance'> & Partial<Pick<ItemLevelDef, 'min' | 'max'>>,
	rng: Rng,
): number => {
	const centre = sourceLevel + def.offset;
	const rolled = def.variance > 0 ? randomInt(rng, centre - def.variance, centre + def.variance) : centre;
	return Math.min(def.max ?? MAX_ITEM_LEVEL, Math.max(def.min ?? 1, clampItemLevel(rolled)));
};

/** How many of a roll group succeed: a random count in min..max, the first `guaranteed` always, the rest by chance. */
const countSuccesses = (rolls: RollsDef, level: number, rng: Rng, chanceMultiplier = 1): number => {
	const count = randomInt(rng, rolls.min, rolls.max);
	const chance = clamp01((rolls.chancePerRoll + (rolls.chancePerLevel ?? 0) * (level - 1)) * chanceMultiplier);
	let hits = 0;
	for (let i = 0; i < count; i++) {
		if (i < (rolls.guaranteed ?? 0) || chance >= 1 || rng() < chance) hits++;
	}
	return hits;
};

/**
 * Picks one affix for an item (the roll of one slot of {@link rollAffixes}, also the enchant craft's): a weighted pick among the affixes that fit and whose group is not in `used`, with a roll leaning by `bias`. Null when none fits.
 * The random numbers it draws (the pick, then the roll) are the ones the loot rolls have always drawn, so no sealed roll changes.
 */
export const pickAffix = (
	def: ItemDef,
	level: number,
	rarity: RarityDef,
	used: ReadonlySet<string>,
	data: LootData,
	rng: Rng,
	bias = 0,
): { id: string; roll: number; group: string } | null => {
	const options = Object.values(data.affixes).filter((affix) => !used.has(affix.group) && affixFits(affix, def, level, rarity));
	const affix = weightedPick(options, (a) => a.weight, rng);
	return affix ? { id: affix.id, roll: rollLeaning(rng, bias), group: affix.group } : null;
};

/** Rolls the affixes of an item: a count from the rarity, picked without replacement, one per group, respecting item level and tags. */
const rollAffixes = (def: ItemDef, level: number, rarity: RarityDef, data: LootData, rng: Rng, bias = 0): { id: string; roll: number }[] => {
	if (def.generation === 'named') return [];
	const want = randomInt(rng, rarity.minAffixes, rarity.maxAffixes);
	const picked: { id: string; roll: number }[] = [];
	const groups = new Set<string>();
	for (let i = 0; i < want; i++) {
		const affix = pickAffix(def, level, rarity, groups, data, rng, bias);
		if (!affix) break; // fewer compatible affixes than the rarity wants: take what exists (the validator reports it)
		groups.add(affix.group);
		picked.push({ id: affix.id, roll: affix.roll });
	}
	return picked;
};

const makeInstance = (def: ItemDef, level: number, rarityId: string, data: LootData, rng: Rng, bias = 0): ItemInstance => {
	const rarity = data.rarities[rarityId];
	const quality = rollLeaning(rng, bias);
	return { base: def.id, level, rarity: rarityId, quality, affixes: rollAffixes(def, level, rarity, data, rng, bias) };
};

interface Ctx {
	data: LootData;
	req: LootRequest;
	profile: LootProfile;
	sourceLevel: number;
	/** The monster's level (1 for sources without one): drives the per-level chances */
	level: number;
	rng: Rng;
	/** The pity counters of this kill: starts as the request's and is what the result returns */
	pity: Record<string, number>;
	taken: Set<string>;
	/** How many of each base the player owns (the request's `owned`, duplicates counted), for `preferMissing` */
	ownedCount: Map<string, number>;
	/** Tables whose `noDuplicates` roll found every item of the pool already held (the pity of such a table stays where it is) */
	held: Set<string>;
	trace: RollTrace[];
	warnings: string[];
}

const baseTrace = (ctx: Ctx, table: string, poolId: string, itemLevel: number): RollTrace => ({
	table,
	sourceId: ctx.req.sourceId,
	profileId: ctx.profile.id,
	sourceLevel: ctx.sourceLevel,
	itemLevel,
	poolId,
	eligible: {},
	rarityChances: {},
});

const pityKey = (pity: NonNullable<LootProfile['rarityPity']>): string => `rarity:${pity.group}:${pity.rarity}`;

/** The weight multiplier the profile's rarity pity gives `rarityId` now (1 for every other rarity and for a profile without pity). */
const rarityPityBoost = (ctx: Ctx, rarityId: string): number => {
	const pity = ctx.profile.rarityPity;
	if (!pity || pity.rarity !== rarityId) return 1;
	return Math.min(pity.maxMultiplier, 1 + pity.perMiss * Math.max(0, ctx.pity[pityKey(pity)] ?? 0));
};

/** After a general roll: a roll that could have been the pity rarity (it had an eligible item) and was not it or better adds a miss; a hit resets the counter. */
const noteRarityPity = (ctx: Ctx, byRarity: Record<string, Candidate[]>, rolled: string): void => {
	const pity = ctx.profile.rarityPity;
	if (!pity || !byRarity[pity.rarity]) return;
	const order = (id: string) => ctx.data.rarities[id]?.order ?? 0;
	const key = pityKey(pity);
	ctx.pity[key] = order(rolled) >= order(pity.rarity) ? 0 : (ctx.pity[key] ?? 0) + 1;
};

/** How many copies of a set piece a full set wears: two of a ring (both ring slots), one of the rest */
const copiesWanted = (def: ItemDef): number => (def.slot === 'ring' ? 2 : 1);
const countOwned = (owned: readonly string[] | undefined): Map<string, number> => {
	const counts = new Map<string, number>();
	for (const id of owned ?? []) counts.set(id, (counts.get(id) ?? 0) + 1);
	return counts;
};

/** One equipment roll from a pool with the rarity rolled from the profile's weights (the general path). */
const rollRarityGear = (ctx: Ctx, table: string, poolId: string, itemLevel: number, preferMissing = false): LootDrop | null => {
	const { data, profile } = ctx;
	const trace = baseTrace(ctx, table, poolId, itemLevel);
	ctx.trace.push(trace);
	const all = eligibleCandidates(data, poolId, itemLevel, ctx.req.maxGrade);

	const byRarity: Record<string, Candidate[]> = {};
	const weights: { id: string; weight: number }[] = [];
	for (const [id, weight] of Object.entries(profile.rarityWeights)) {
		const rarity = data.rarities[id];
		if (!rarity?.enabled || !(weight > 0)) continue;
		if (itemLevel < (profile.rarityLevelGate?.[id] ?? 1)) continue;
		if (ctx.req.onlyRarities && !ctx.req.onlyRarities.includes(id)) continue;
		const ceiling = ctx.req.maxRarity ? data.rarities[ctx.req.maxRarity] : undefined;
		if (ceiling && rarity.order > ceiling.order) continue;
		const scale = ctx.req.rarityScale?.[id] ?? 1;
		if (!(scale > 0)) continue;
		// Luck moves the odds toward rare and better; the weights are normalised after, so the other rarities lose share, not weight
		const lucky = rarity.order >= LUCK.rarityFromOrder ? rarityLuckMultiplier(ctx.req.luck ?? 0) * (1 + (ctx.req.epicFindPct ?? 0) / 100) : 1;
		const candidates = all.filter(
			(c) =>
				c.def.generation === 'base' &&
				(c.def.dropRarities ?? c.def.allowedRarities)?.includes(id) &&
				(!ctx.req.slot || c.def.slot === ctx.req.slot) &&
				(!ctx.req.weaponType || c.def.weaponType === ctx.req.weaponType) &&
				(!ctx.req.grade || gradeOfItem(c.def) === ctx.req.grade),
		);
		trace.eligible[id] = candidates.length;
		if (candidates.length === 0) continue;
		// a table with `preferMissing` (a boss's set) takes a piece the player does not own yet while any of this rarity remain; a ring counts as missing until two are owned (a set fills both ring slots)
		const missing = preferMissing ? candidates.filter((c) => (ctx.ownedCount.get(c.def.id) ?? 0) < copiesWanted(c.def)) : [];
		byRarity[id] = missing.length ? missing : candidates;
		const boost = ctx.req.rarityBoost?.rarity === id ? Math.max(0, ctx.req.rarityBoost.multiplier) : 1;
		weights.push({ id, weight: weight * scale * lucky * boost * rarityPityBoost(ctx, id) });
	}
	const total = weights.reduce((sum, w) => sum + w.weight, 0);
	for (const w of weights) trace.rarityChances[w.id] = w.weight / total;

	const rarityId = weightedPick(weights, (w) => w.weight, ctx.rng)?.id;
	if (!rarityId) {
		trace.note = 'no eligible item for any weighted rarity';
		ctx.warnings.push(`${ctx.req.sourceId}/${table}: nothing eligible in pool ${poolId} at item level ${itemLevel}`);
		return null;
	}
	noteRarityPity(ctx, byRarity, rarityId);
	const def = weightedPick(byRarity[rarityId], (c) => c.weight, ctx.rng)!.def;
	if (preferMissing) {
		ctx.taken.add(def.id);
		ctx.ownedCount.set(def.id, (ctx.ownedCount.get(def.id) ?? 0) + 1);
	}
	const item = makeInstance(def, itemLevel, rarityId, data, ctx.rng, ctx.req.qualityBias);
	trace.rarity = rarityId;
	trace.itemId = def.id;
	trace.quality = item.quality;
	trace.affixes = item.affixes.map((a) => a.id);
	return { kind: 'gear', item };
};

/** One item from a pool as the item defines itself: a named piece with its fixed rarity, or a consumable with its quantity. */
const rollFixed = (ctx: Ctx, table: BonusTable, itemLevel: number): LootDrop | null => {
	const { data } = ctx;
	const pool = data.pools[table.poolId];
	const trace = baseTrace(ctx, table.id, table.poolId, itemLevel);
	ctx.trace.push(trace);
	let candidates = eligibleCandidates(data, table.poolId, itemLevel);
	trace.eligible.all = candidates.length;
	if (table.preferMissing) {
		const missing = candidates.filter((c) => !ctx.taken.has(c.def.id));
		if (missing.length) candidates = missing;
	}
	// a unique item has no duplicate: what the player holds (and what this request already gave) is out, and a pool that is all held gives nothing (not a data problem, so no warning)
	if (table.noDuplicates && candidates.length > 0) {
		candidates = candidates.filter((c) => !ctx.taken.has(c.def.id));
		if (candidates.length === 0) {
			trace.note = 'every item of the pool is already held';
			ctx.held.add(table.id);
			return null;
		}
	}
	const pick = weightedPick(candidates, (c) => c.weight, ctx.rng);
	if (!pick) {
		trace.note = 'pool empty at this item level';
		ctx.warnings.push(`${ctx.req.sourceId}/${table.id}: pool ${table.poolId} has nothing at item level ${itemLevel}`);
		return null;
	}
	return drawFixed(ctx, trace, pick.def, itemLevel, pool?.quantities?.[pick.def.id] ?? 1);
};

const drawFixed = (ctx: Ctx, trace: RollTrace, def: ItemDef, itemLevel: number, qty: number): LootDrop => {
	trace.itemId = def.id;
	if (def.kind === 'consumable' || !def.slot) return { kind: 'consumable', id: def.id, qty };
	ctx.taken.add(def.id);
	const rarityId = def.fixedRarity ?? Object.keys(ctx.data.rarities)[0];
	const item = makeInstance(def, itemLevel, rarityId, ctx.data, ctx.rng);
	trace.rarity = rarityId;
	trace.quality = item.quality;
	trace.affixes = item.affixes.map((a) => a.id);
	return { kind: 'gear', item };
};

const capped = (ctx: Ctx, def: ItemLevelDef): ItemLevelDef => ({
	...def,
	min: Math.max(def.min, ctx.req.minItemLevel ?? 1),
	max: Math.min(def.max ?? MAX_ITEM_LEVEL, ctx.req.maxItemLevel ?? MAX_ITEM_LEVEL),
});

/** Runs one bonus table; returns what it dropped and whether it triggered. */
const runTable = (ctx: Ctx, table: BonusTable): { drops: LootDrop[]; triggered: boolean } => {
	const key = `${ctx.profile.id}:${table.id}`;
	const misses = ctx.req.pity?.[key] ?? 0;
	const pityBonus = table.pity ? Math.min(table.pity.maxBonus, table.pity.perMiss * misses) : 0;
	const chance = table.firstGuaranteed && ctx.req.firstLegendary ? 1 : clamp01((table.chance ?? 1) + (table.chancePerLevel ?? 0) * (ctx.level - 1) + pityBonus);
	const triggered = chance >= 1 || ctx.rng() < chance;
	if (!triggered) return { drops: [], triggered: false };

	const levelDef = capped(ctx, { ...ctx.profile.itemLevel, ...table.itemLevel });
	const drops: LootDrop[] = [];
	if (table.takeAll) {
		const itemLevel = rollItemLevel(ctx.sourceLevel, levelDef, ctx.rng);
		const pool = ctx.data.pools[table.poolId];
		for (const c of eligibleCandidates(ctx.data, table.poolId, itemLevel)) {
			const trace = baseTrace(ctx, table.id, table.poolId, itemLevel);
			ctx.trace.push(trace);
			drops.push(drawFixed(ctx, trace, c.def, itemLevel, pool?.quantities?.[c.def.id] ?? 1));
		}
		return { drops, triggered: true };
	}
	const hits = countSuccesses(table.rolls ?? { min: 1, max: 1, chancePerRoll: 1 }, ctx.level, ctx.rng);
	for (let i = 0; i < hits; i++) {
		const itemLevel = rollItemLevel(ctx.sourceLevel, levelDef, ctx.rng);
		const drop = table.mode === 'rolled' ? rollRarityGear(ctx, table.id, table.poolId, itemLevel, table.preferMissing) : rollFixed(ctx, table, itemLevel);
		if (drop) drops.push(drop);
	}
	return { drops, triggered: true };
};

/**
 * Everything one source gives. `data` and `rng` are injectable so tests and the simulator are reproducible.
 *
 * The one loot pipeline. Every source (monster, boss, chest, the merchant's shelf) goes through it:
 *
 * `source -> loot profile -> roll count -> source level -> item level -> eligible items -> rarity -> item -> instance (+ bonus tables)`
 *
 * Quantity, rarity, level and eligibility are separate steps; nothing in the generator names a rarity, an item or a monster. Data is `src/catalog/lootConfig.ts` (sources, profiles, pools), `src/catalog/rarity.ts`,
 * `src/catalog/affixes.ts` and the item catalog; the code is pure, with an injectable `rng`, so tests and `npm run loot-sim` are reproducible.
 *
 * 1. A **source** ({@link LOOT_SOURCES}) names a **profile**. A monster passes its own level; a chest and the shelf get theirs from the castle level ({@link resolveSourceLevel}); never from the player's level.
 * 2. The profile's `rolls` decide how many equipment rolls succeed: a random count in `min..max`, the first `guaranteed` always, the rest at `chancePerRoll + chancePerLevel x (level - 1)`,
 *    times the Luck drop-chance multiplier ({@link dropChanceMultiplier}). A lucky monster adds `extraGearRolls`.
 * 3. Each success rolls an **item level** around the source level (`offset +/- variance`, clamped to the profile and to `maxItemLevel`, {@link rollItemLevel}).
 * 4. The **eligible** items are the profile's pool members whose item level window contains that level (and whose grade is at most `maxGrade`).
 * 5. The **rarity** is rolled from the profile's relative `rarityWeights` among the rarities that have an eligible base at that level and pass `rarityLevelGate`; Luck multiplies the weights of rare and better
 *    ({@link rarityLuckMultiplier}), so the other rarities lose share, not weight.
 * 6. The **item** is a weighted pick among the candidates of that rarity; an **instance** gets a quality roll (0-100) and, from the rarity's affix count, affixes picked without replacement, one per group.
 * 7. **Bonus tables** add reward channels on top: a targeted pool (named items), potions, a boss's own pool. `placement` says how a table combines with the general rolls: `extra` adds (default),
 *    `fallback` only runs when no equipment has dropped, `replace` cancels the gear when it triggers (a chest's legendary weapon). A table may carry pity: each miss adds `perMiss` to its chance (up to `maxBonus`), a drop resets it.
 *    A table with `noDuplicates` never gives an item the request's `owned` list holds (a unique legendary has no copy; a roll that finds everything held gives nothing and leaves the pity alone), and one with `firstGuaranteed` always triggers when the request says `firstLegendary` (the account's first legendary, `LEGENDARY_FIRST`).
 *
 * Drops reach the bag through {@link receiveDrops}: the auto-sell filter ({@link isAutoSold}) sells what it matches, the rest goes into the bag, and what does not fit turns into gold.
 *
 * @category Loot/Pipeline
 * @order 1
 * @see LOOT_SOURCES, LOOT_PROFILES, receiveDrops, validateLootData
 */
export const generateLoot = (req: LootRequest, rng: Rng, data: LootData = LOOT_DATA): LootResult => {
	const warnings: string[] = [];
	const source = data.sources[req.sourceId];
	const profile = source ? data.profiles[source.lootProfileId] : undefined;
	if (!source || !profile || !profile.enabled) {
		warnings.push(source ? `${req.sourceId}: loot profile ${source.lootProfileId} is missing or disabled` : `unknown loot source ${req.sourceId}`);
		return { drops: [], sourceLevel: 1, pity: { ...req.pity }, trace: [], warnings };
	}

	const level = Math.max(1, Math.floor(req.level ?? 1));
	if (req.level === undefined && !source.level) warnings.push(`${req.sourceId}: the source has no level of its own and the caller gave none`);
	const sourceLevel = req.level !== undefined ? clampItemLevel(req.level) : source.level ? resolveSourceLevel(source.level, req.castleLevel ?? 1) : 1;
	const pity: Record<string, number> = { ...req.pity };
	const ctx: Ctx = {
		data,
		req,
		profile,
		sourceLevel,
		level,
		rng,
		pity,
		taken: new Set(req.owned ?? []),
		ownedCount: countOwned(req.owned),
		held: new Set(),
		trace: [],
		warnings,
	};

	let drops: LootDrop[] = [];
	if (profile.generalPoolId) {
		const hits =
			countSuccesses(profile.rolls, level, rng, dropChanceMultiplier(req.luck ?? 0) * (1 + (req.dropChancePct ?? 0) / 100)) +
			Math.max(0, Math.floor(req.extraGearRolls ?? 0));
		for (let i = 0; i < hits; i++) {
			const itemLevel = rollItemLevel(sourceLevel, capped(ctx, profile.itemLevel), rng);
			const drop = rollRarityGear(ctx, 'general', profile.generalPoolId, itemLevel);
			if (drop) drops.push(drop);
		}
	}

	for (const table of profile.bonusTables) {
		const placement = table.placement ?? 'extra';
		if (placement === 'fallback' && drops.some((d) => d.kind === 'gear')) continue;
		const { drops: extra, triggered } = runTable(ctx, table);
		if (table.pity) {
			const key = `${profile.id}:${table.id}`;
			// a roll that triggered but found every item already held (`noDuplicates`) gave nothing: the counter neither resets nor counts a miss
			if (!(triggered && extra.length === 0 && ctx.held.has(table.id))) pity[key] = triggered ? 0 : (pity[key] ?? 0) + 1;
		}
		if (placement === 'replace' && triggered && extra.length) drops = drops.filter((d) => d.kind !== 'gear');
		drops.push(...extra);
	}
	return { drops, sourceLevel, pity, trace: ctx.trace, warnings };
};
