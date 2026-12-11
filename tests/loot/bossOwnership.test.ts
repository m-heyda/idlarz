import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BIOME_LOOT, BOSS_LOOT, OPEN_SETS, bossSourceId, buildBossLoot, type BossLootDef } from '@/catalog';
import { SET_DEFS } from '@/catalog/sets';
import { SET_WINDOW_START, type SetGrade } from '@/catalog/items/grades';
import { SPECIAL_SET } from '@/catalog/items/ladder';
import { MONSTERS } from '@/config/combatConfig';
import { limitOf } from '@/lib/limits';
import { LOOT_DATA, type LootData } from '@/lib/loot/data';
import { generateLoot } from '@/lib/loot/generate';
import { eligibleCandidates } from '@/lib/loot/pools';
import { validateLootData } from '@/lib/loot/validate';
import { mulberry32 } from '@/lib/rng';

// IDL-44: bosses own their drops. The set pieces and the named uniques of a biome come only from its boss. See `BOSS_LOOT` in src/catalog/lootConfig.ts.

const biomes = Object.keys(BOSS_LOOT) as (keyof typeof BOSS_LOOT)[];
const bossOf = (biome: string) => Object.values(MONSTERS).find((m) => m.grade === 'boss' && m.spawn.biomes[0] === biome)!;

/** Every item a source can give: its general pool and each bonus table's pool, at every level the source can have (and the item level offsets of its tables) */
const reachable = (data: LootData, sourceId: string): Map<string, Set<string>> => {
	const source = data.sources[sourceId];
	const profile = data.profiles[source.lootProfileId];
	const out = new Map<string, Set<string>>();
	const add = (pool: string, level: number) => {
		for (const c of eligibleCandidates(data, pool, level)) {
			if (!out.has(c.def.id)) out.set(c.def.id, new Set());
			out.get(c.def.id)!.add(pool);
		}
	};
	for (let level = source.levels!.min; level <= source.levels!.max; level++) {
		if (profile.generalPoolId) add(profile.generalPoolId, level + profile.itemLevel.offset);
		for (const table of profile.bonusTables)
			add(table.poolId, Math.max(table.itemLevel?.min ?? 1, level + (table.itemLevel?.offset ?? profile.itemLevel.offset)));
	}
	return out;
};

test('every boss of the roster has a loot source of its own, one per biome', () => {
	assert.deepEqual(biomes.sort(), Object.keys(BIOME_LOOT).sort());
	// the retired stand-in bosses keep their loot source but never spawn: one live boss per biome
	const bosses = Object.entries(MONSTERS).filter(([, m]) => m.grade === 'boss' && !('retired' in m));
	assert.equal(bosses.length, biomes.length, 'one boss per biome');
	for (const [id, boss] of bosses) {
		const biome = boss.spawn.biomes[0];
		assert.equal(boss.lootSourceId, bossSourceId(biome), id);
		const source = LOOT_DATA.sources[boss.lootSourceId];
		assert.ok(source, `${id}: source exists`);
		assert.equal(source.lootProfileId, boss.lootSourceId, `${id}: profile of its own`);
		assert.ok(LOOT_DATA.profiles[source.lootProfileId].enabled);
	}
	assert.equal(new Set(bosses.map(([, m]) => m.lootSourceId)).size, bosses.length, 'no two bosses share a source');
});

test('a boss source covers every level its boss can have (spawn window plus growth), and the shipped data validates', () => {
	for (const biome of biomes) {
		const { spawnWindow } = bossOf(biome);
		const levels = LOOT_DATA.sources[bossSourceId(biome)].levels!;
		assert.ok(levels.min <= spawnWindow.base, `${biome}: min level`);
		assert.ok(
			levels.max >= spawnWindow.cap + limitOf('monsterGrowthLevels'),
			`${biome}: max level ${levels.max} vs ${spawnWindow.cap + limitOf('monsterGrowthLevels')}`,
		);
	}
	assert.deepEqual(validateLootData().errors, []);
});

test("no boss drops another biome's set, or any set it does not own; every unique has exactly one boss", () => {
	const setOf = (id: string) => LOOT_DATA.items[id].set;
	const uniqueOwners = new Map<string, string[]>();
	for (const biome of biomes) {
		const owned = BOSS_LOOT[biome].setId;
		for (const [id, pools] of reachable(LOOT_DATA, bossSourceId(biome))) {
			const set = setOf(id);
			if (set) assert.equal(set, owned, `${bossSourceId(biome)} can drop ${id} (set ${set}), but owns ${owned ?? 'no set'}`);
			if (LOOT_DATA.items[id].generation === 'named') {
				assert.ok(
					[...pools].every((p) => p === `boss_unique_${biome}`),
					`${bossSourceId(biome)}: ${id} comes from ${[...pools]} and not only its unique pool`,
				);
				uniqueOwners.set(id, [...(uniqueOwners.get(id) ?? []), biome]);
			}
		}
		for (const id of BOSS_LOOT[biome].uniques)
			assert.ok(
				LOOT_DATA.items[id]?.pools?.some((p) => p === 'legendary_weapons' || p === 'legendary_top'),
				`${id} is a legendary weapon`,
			);
	}
	for (const biome of biomes) for (const id of BOSS_LOOT[biome].uniques) assert.deepEqual(uniqueOwners.get(id), [biome], `${id} has exactly one boss`);
	// the generic `boss` source (debug panel, craft-sim) drops no named item and no set piece either
	for (const [id] of reachable(LOOT_DATA, 'boss'))
		assert.ok(!LOOT_DATA.items[id].set && LOOT_DATA.items[id].generation !== 'named', `generic boss drops ${id}`);
});

test('set pieces come only from their boss: the general pools hold none (except an open set), so no other source can drop them', () => {
	const sets = SET_DEFS.filter((s) => !s.retired).map((s) => s.id);
	const owned = biomes.flatMap((b) => (BOSS_LOOT[b].setId ? [BOSS_LOOT[b].setId!] : []));
	// every set has exactly one boss (owner 2026-12-11); an open set (Obsidian) also drops from the general pools
	assert.deepEqual([...owned].sort(), [...sets].sort(), 'every set is owned by one boss');
	assert.equal(new Set(owned).size, owned.length, 'a set has one owner');
	for (const set of OPEN_SETS) assert.ok(owned.includes(set), `the open set ${set} has a boss too`);
	for (const source of Object.values(LOOT_DATA.sources)) {
		if (source.id.startsWith('boss')) continue;
		for (const [id] of reachable(
			{ ...LOOT_DATA, sources: { ...LOOT_DATA.sources, [source.id]: { ...source, levels: source.levels ?? { min: 1, max: 100 } } } },
			source.id,
		)) {
			const set = LOOT_DATA.items[id].set;
			if (set) assert.ok(OPEN_SETS.includes(set), `${source.id} drops ${id} of the closed set ${set}`);
		}
	}
});

test("a boss's set table has a piece at every level the boss can have, and a special set's window starts at its boss's lowest level", () => {
	for (const biome of biomes) {
		const { setId, levels, setMinItemLevel } = BOSS_LOOT[biome];
		if (!setId) continue;
		for (let level = levels.min; level <= levels.max; level++) {
			const at = Math.max(setMinItemLevel ?? 1, level);
			assert.ok(eligibleCandidates(LOOT_DATA, `boss_set_${biome}`, at).length > 0, `${biome} boss (${setId}) has no piece at item level ${at}`);
		}
	}
	for (const [grade, setId] of Object.entries(SPECIAL_SET) as [SetGrade, string][]) {
		const biome = biomes.find((b) => BOSS_LOOT[b].setId === setId)!;
		assert.equal(SET_WINDOW_START[grade], BOSS_LOOT[biome].levels.min, `${setId} starts at the ${biome} boss's lowest level`);
		for (const def of Object.values(LOOT_DATA.items).filter((d) => d.set === setId)) {
			assert.equal(def.enabled, true, def.id);
			assert.deepEqual(def.dropRarities, ['legendary'], `${def.id} drops legendary`);
		}
	}
});

// ---- a boss with a set (the structure is proved on a copy where the tundra boss owns Blightbound and no other boss owns a set) ------------------------------------

const withSet = (setId: string | null, biome: keyof typeof BOSS_LOOT = 'tundra'): LootData => {
	const data = JSON.parse(JSON.stringify(LOOT_DATA)) as LootData;
	const loot: Record<string, BossLootDef> = Object.fromEntries(biomes.map((b) => [b, { ...BOSS_LOOT[b], setId: b === biome ? setId : null }]));
	const built = buildBossLoot(loot);
	Object.assign(data.pools, built.pools);
	Object.assign(data.profiles, built.profiles);
	Object.assign(data.sources, built.sources);
	// the set's pieces are live and reachable at boss levels in this copy
	for (const def of Object.values(data.items)) {
		if (def.set === 'blightbound') {
			def.enabled = true;
			def.minItemLevel = 1;
			def.maxItemLevel = 100;
			delete def.dropLevels;
		}
	}
	return data;
};

test('a boss that owns a set drops its pieces (missing ones first, certain within a few kills) and no other boss drops them', () => {
	const data = withSet('blightbound');
	const pieces = Object.values(data.items).filter((d) => d.set === 'blightbound');
	assert.ok(pieces.length >= 12, `a set has its pieces (${pieces.length})`);
	assert.ok(validateLootData(data).errors.length === 0, validateLootData(data).errors.join('; '));
	const rng = mulberry32(44);
	// a full set wears every piece once and the ring twice (both ring slots): the table treats a ring as missing until two are owned
	const wanted = (id: string) => (data.items[id].slot === 'ring' ? 2 : 1);
	const need = pieces.reduce((n, d) => n + wanted(d.id), 0);
	const owned: string[] = [];
	const count = (id: string) => owned.filter((o) => o === id).length;
	let pity: Record<string, number> = {};
	let kills = 0;
	while (owned.length < need && kills < 200) {
		kills++;
		const r = generateLoot({ sourceId: 'boss_tundra', level: 40, owned, pity }, rng, data);
		pity = r.pity;
		const got = r.drops.flatMap((d) => (d.kind === 'gear' && data.items[d.item.base].set ? [d.item.base] : []));
		assert.ok(got.length <= 1, 'at most one set piece per kill');
		for (const id of got) {
			assert.ok(count(id) < wanted(id), `${id}: a duplicate while pieces are missing`);
			owned.push(id);
		}
	}
	assert.equal(owned.length, need, `a full set after ${kills} kills`);
	assert.ok(kills >= need && kills <= 60, `${kills} kills for ${need} pieces`);
	for (const biome of ['plains', 'forest', 'swamp'] as const)
		for (let i = 0; i < 400; i++)
			for (const d of generateLoot({ sourceId: bossSourceId(biome), level: 30 + (i % 10) }, rng, data).drops)
				assert.ok(d.kind !== 'gear' || !data.items[d.item.base].set, `${biome} boss dropped a set piece`);
});

test('the set table has pity: it triggers within the bound after misses, and the pity counter resets on a piece', () => {
	const data = withSet('blightbound');
	const miss = () => 0.999;
	let pity: Record<string, number> = {};
	for (let i = 0; i < 3; i++) pity = generateLoot({ sourceId: 'boss_tundra', level: 40, pity }, miss, data).pity;
	assert.equal(pity['boss_tundra:set'], 3);
	// 50 % + 3 x 15 % pity (capped at +50 %): a roll of 0.9 still wins
	const win = generateLoot({ sourceId: 'boss_tundra', level: 40, pity }, () => 0.9, data);
	assert.equal(win.pity['boss_tundra:set'], 0);
	assert.equal(win.drops.filter((d) => d.kind === 'gear' && data.items[d.item.base].set).length, 1);
});
