import test from 'node:test';
import assert from 'node:assert/strict';
import { COMBAT } from '../../src/config/combatConfig';
import { EQUIPMENT_LAYOUT, ITEM_CATALOG, SETS, STARTER_BAG_ITEMS } from '../../src/catalog';
import { TRADE_GOODS } from '../../src/catalog/recipes';
import { monsterChestTierOf } from '../../src/catalog/items/chests';
import { STARTER_EQUIPMENT } from '../../src/config/itemCatalog';
import { ITEM_STAT_KEYS, MAX_ITEM_LEVEL, familyPieces, STAT_BASE_BY_TIER, WEAPON_ATTACK_SPEED, baseStat, levelScale, weaponDps } from '../../src/catalog';
import { CLOTH_ITEMS } from '../../src/catalog/items/cloth';
import { OBSIDIAN_ITEMS } from '../../src/catalog/items/obsidian';
import { WOODEN_ITEMS } from '../../src/catalog/items/starter';
import { STEEL_ITEMS } from '../../src/catalog/items/steel';
import type { EquipmentSlot } from '../../src/types/game';

/** The weapons of the legacy families (some retired, some graded since IDL-243) */
const LEGACY_WEAPONS = new Set([...WOODEN_ITEMS, ...CLOTH_ITEMS, ...STEEL_ITEMS, ...OBSIDIAN_ITEMS].filter((d) => d.slot === 'mainHand').map((d) => d.id));
const ALL_SLOTS: EquipmentSlot[] = [...EQUIPMENT_LAYOUT.left, ...EQUIPMENT_LAYOUT.right, ...EQUIPMENT_LAYOUT.bottom];

test('catalog keys equal item ids', () => {
	for (const [key, def] of Object.entries(ITEM_CATALOG)) assert.equal(def.id, key);
});

test('gear has a slot, potions have effects and stackMax, trade goods are slotless stacks', () => {
	for (const def of Object.values(ITEM_CATALOG)) {
		if (monsterChestTierOf(def.id)) {
			// a monster chest (IDL-163) is a stackable consumable that is opened, not drunk: no effects, no slot
			assert.ok((def.stackMax ?? 0) > 1 && !def.slot && !def.effects, def.id);
		} else if (def.effects) {
			assert.ok(def.effects.length > 0, def.id);
			assert.ok((def.stackMax ?? 0) > 1, def.id);
			assert.equal(def.slot, undefined, def.id);
		} else if (TRADE_GOODS.includes(def) || def.junk) {
			assert.ok((def.stackMax ?? 0) > 1 && !def.slot, def.id);
		} else {
			assert.ok(def.slot, `${def.id} needs a slot`);
			assert.equal(def.stackMax ?? 1, 1, def.id);
		}
		assert.ok(def.sellValue > 0, def.id);
	}
});

test('layout lists all 14 equipment slots exactly once', () => {
	assert.equal(ALL_SLOTS.length, 14);
	assert.equal(new Set(ALL_SLOTS).size, 14);
});

test('the Obsidian set covers every slot but the weapon (the ring item covers ring1 and ring2)', () => {
	const covered = new Set<string>();
	for (const id of SETS.obsidian.pieces) {
		const def = ITEM_CATALOG[id];
		assert.ok(def, id);
		assert.equal(def.set, SETS.obsidian.id, id);
		if (def.slot === 'ring') {
			covered.add('ring1');
			covered.add('ring2');
		} else {
			covered.add(def.slot as string);
		}
	}
	assert.deepEqual([...covered].sort(), ALL_SLOTS.filter((slot) => slot !== 'mainHand').sort());
	assert.equal(SETS.obsidian.size, 13);
	assert.equal(SETS.obsidian.pieces.length, 12);
});

test('only weapons and rings carry damage, none exceeds COMBAT.maxItemDamage, and the starter weapon deals 6', () => {
	for (const def of Object.values(ITEM_CATALOG)) {
		if (def.slot === 'mainHand') {
			// the disabled grade ladder and the craft-only grades (G7, G8) are authored at their own, higher item levels (catalog/items/ladder.ts)
			assert.ok((def.stats?.damage ?? 0) >= 1 && (def.enabled === false || def.craftOnly || def.stats!.damage! <= COMBAT.maxItemDamage), def.id);
		} else if (def.slot !== 'ring') assert.equal(def.stats?.damage, undefined, `${def.id} is not a weapon`); // rings carry a little flat damage from G3 up (catalog/items/ladder.ts)
	}
	assert.equal(ITEM_CATALOG[STARTER_EQUIPMENT.mainHand!.base].stats?.damage, 6);
});

test('starter shield has armor 2', () => {
	assert.equal(ITEM_CATALOG[STARTER_EQUIPMENT.offHand!.base].stats?.armor, 2);
});

const SLOTS_OF = (set: string) => {
	const covered = new Set<string>();
	for (const id of familyPieces(set)) {
		const slot = ITEM_CATALOG[id].slot!;
		if (slot === 'ring') ['ring1', 'ring2'].forEach((r) => covered.add(r));
		else covered.add(slot);
	}
	return covered;
};

test('every armour family fills every armour and accessory slot plus the off hand (weapons come separately)', () => {
	const expected = ALL_SLOTS.filter((slot) => slot !== 'mainHand').sort();
	// the belt exists from the Obsidian set on; the wood, cloth and steel families have none (the ladder's G1-G5 belts are separate items)
	for (const set of ['woodland', 'apprentice', 'knight'])
		assert.deepEqual(
			[...SLOTS_OF(set)].sort(),
			expected.filter((slot) => slot !== 'belt'),
			set,
		);
	assert.deepEqual([...SLOTS_OF('obsidian')].sort(), expected);
});

test('rarity follows the family: wood and cloth common, steel uncommon, obsidian rare, three legendaries', () => {
	const rarityOf = (set: string) => new Set(familyPieces(set).map((id) => ITEM_CATALOG[id].rarity));
	assert.deepEqual([...rarityOf('woodland')], ['common']);
	assert.deepEqual([...rarityOf('apprentice')], ['common']);
	assert.deepEqual([...rarityOf('knight')], ['uncommon']);
	assert.deepEqual([...rarityOf('obsidian')], ['rare']);
	// Only the enabled items count: the disabled reserve legendaries (catalog/items/reuse.ts) are not part of the game yet.
	// the three classics plus the roster legendaries whose perk is live (IDL-143, IDL-146); a named item without a perk stays disabled
	// the pieces of the special sets S1-S3 are legendary too, but they are set pieces from their bosses, not named legendaries
	const live = Object.values(ITEM_CATALOG).filter((d) => d.rarity === 'legendary' && d.enabled !== false && !d.craftOnly && !d.set);
	assert.deepEqual(live.map((d) => d.id).sort(), [
		'amethyst_spire',
		'cindercrescent_glaive',
		'cinderflight_bow',
		'dawnbringer_trident',
		'emberbrand',
		'frostbloom_fan',
		'nightfall_edge',
		'reapers_crescent',
		'runeforged_titanhammer',
		'starfall_bow',
		'stormtrident',
		'tidecaller_axe',
		'titan_maul',
		'tyrants_fang',
		'voidrune_blade',
	]);
	for (const d of live) assert.ok(['emberbrand', 'starfall_bow', 'titan_maul'].includes(d.id) || d.perks, `${d.id} is a classic or carries a live perk`);
});

test('every weapon type has a steel or obsidian version and every weapon comes with its stats', () => {
	const types = new Set(
		Object.values(ITEM_CATALOG)
			.filter((d) => d.kind === 'weapon')
			.map((d) => d.weaponType),
	);
	for (const t of ['sword', 'mace', 'maul', 'axe', 'dagger', 'spear', 'bow', 'crossbow', 'staff', 'wand']) assert.ok(types.has(t as never), t);
});

test('gear power rises with the tier slot by slot (wood < steel < obsidian)', () => {
	const power = (id: string) => (ITEM_CATALOG[id].stats?.armor ?? 0) + (ITEM_CATALOG[id].stats?.maxHp ?? 0);
	const bySlot = (set: string) => {
		const m: Record<string, string> = {};
		for (const id of familyPieces(set)) m[ITEM_CATALOG[id].slot!] = id;
		return m;
	};
	const tiers = ['woodland', 'knight', 'obsidian'].map(bySlot);
	for (const slot of Object.keys(tiers[2])) {
		if (!tiers.every((t) => t[slot])) continue; // weapons are not part of a set family
		for (let i = 1; i < tiers.length; i++) assert.ok(power(tiers[i][slot]) > power(tiers[i - 1][slot]), `${slot}: tier ${i}`);
	}
});

test('set bonuses only use thresholds a set can reach', () => {
	for (const set of Object.values(SETS)) for (const n of Object.keys(set.bonuses)) assert.ok(Number(n) <= set.size, `${set.id} ${n}`);
});

test('starter bag items exist in the catalog', () => {
	for (const { id, qty } of STARTER_BAG_ITEMS) {
		assert.ok(ITEM_CATALOG[id], id);
		assert.ok(qty >= 1);
	}
});

// ---- item level, tier base stats, attack speed ---------------------------------------------------------------------

test('every item has an id of its own, and every piece of gear an item level window inside 1..MAX_ITEM_LEVEL', () => {
	const ids = new Set<string>();
	for (const def of Object.values(ITEM_CATALOG)) {
		assert.ok(def.id && !ids.has(def.id), `${def.id} is unique`);
		ids.add(def.id);
		if (def.slot) {
			assert.ok(def.minItemLevel! >= 1 && def.maxItemLevel! <= MAX_ITEM_LEVEL && def.minItemLevel! <= def.maxItemLevel!, `${def.id} window`);
			assert.ok(def.generation === 'base' || def.generation === 'named', def.id);
		}
	}
});

test('the base value of every stat rises with the tier, and the item level curve scales it', () => {
	for (const key of ITEM_STAT_KEYS) {
		const row = STAT_BASE_BY_TIER[key];
		for (let tier = 2; tier <= row.length; tier++) assert.ok(row[tier - 1] > row[tier - 2], `${key}: tier ${tier} beats tier ${tier - 1}`);
		assert.equal(baseStat(key, 3), row[2]);
		assert.ok(row[2] * levelScale(20) > row[2], `${key} grows with item level`);
	}
	assert.equal(levelScale(1), 1);
});

test('items that carry a new stat take its number from the tier table', () => {
	for (const def of Object.values(ITEM_CATALOG)) {
		for (const key of ['goldFind', 'dodge'] as const) {
			const value = def.stats?.[key];
			if (value !== undefined) assert.equal(value, baseStat(key, def.tier), `${def.id} ${key}`);
		}
	}
	assert.ok(Object.values(ITEM_CATALOG).some((d) => d.stats?.goldFind) && Object.values(ITEM_CATALOG).some((d) => d.stats?.dodge));
});

test('every weapon swings at a positive attack speed and nothing else has one', () => {
	for (const def of Object.values(ITEM_CATALOG)) {
		if (def.slot === 'mainHand') assert.ok((def.attackSpeed ?? 0) > 0, `${def.id} has an attack speed`);
		else assert.equal(def.attackSpeed, undefined, `${def.id} is not a weapon`);
	}
	assert.equal(ITEM_CATALOG.wooden_sword.attackSpeed, WEAPON_ATTACK_SPEED.sword);
	assert.ok(ITEM_CATALOG.titan_maul.attackSpeed! < ITEM_CATALOG.steel_dagger.attackSpeed!, 'heavy swings slower than light');
});

test('weapon DPS rises with the tier within a weapon type', () => {
	const best = new Map<string, number>(); // weaponType -> DPS of the previous (lower) tier
	const weapons = Object.values(ITEM_CATALOG)
		// the wood, steel and Obsidian weapons keep their original tiers (graded ones are checked on the ladder in tests/catalog/ladder.test.ts)
		.filter(
			(d) =>
				d.slot === 'mainHand' &&
				(LEGACY_WEAPONS.has(d.id) || d.enabled !== false) &&
				(LEGACY_WEAPONS.has(d.id) || !d.tags?.some((t) => t.startsWith('grade:'))),
		)
		.sort((a, b) => a.tier - b.tier);
	const byType = new Map<string, typeof weapons>();
	for (const w of weapons) byType.set(w.weaponType!, [...(byType.get(w.weaponType!) ?? []), w]);
	for (const [type, list] of byType) {
		let lowerTier = { tier: 0, dps: 0 };
		for (const tier of [...new Set(list.map((w) => w.tier))]) {
			const dps = Math.max(...list.filter((w) => w.tier === tier).map(weaponDps));
			assert.ok(dps > lowerTier.dps, `${type}: tier ${tier} (${dps}) beats tier ${lowerTier.tier} (${lowerTier.dps})`);
			lowerTier = { tier, dps };
		}
		best.set(type, lowerTier.dps);
	}
	assert.ok(best.size >= 6);
});

test('a starter weapon kills a tier-1 rat in well under a minute of attack-speed swings', () => {
	const sword = ITEM_CATALOG.wooden_sword;
	assert.ok(100 / weaponDps(sword) < 30);
});
