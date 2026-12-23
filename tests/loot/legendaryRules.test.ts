import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BOSS_LOOT, ITEM_CATALOG, LEGENDARY_FIRST, MONSTER_LEGENDARY_IDS, bossSourceId } from '@/catalog';
import { MONSTERS } from '@/config/combatConfig';
import { generateLoot } from '@/lib/loot/generate';
import { mulberry32 } from '@/lib/rng';
import { api, growTo } from '../helpers';
import { honestGame, memoryRepo, T0 } from '../audit/cheats';
import { acceptSave } from '../../src/lib/cloudSave/pipeline';
import { encodeSave } from '../../src/lib/saveFormat';
import { inventoryFromCore } from '../../src/lib/offline/inventory';
import { newLedger } from '../../src/lib/offline/ledger';
import { payKill } from '../../src/lib/offline/reward';
import { emptyBank } from '../../src/lib/offline/tickets';
import { readStats, statsToJson } from '../../src/lib/offline/stats';

// IDL-402: the first legendary is guaranteed, and a legendary the player holds never drops again. See `LEGENDARY_FIRST` and `BonusTable.noDuplicates` in src/catalog/lootConfig.ts.

const biome = 'forest';
const unique = BOSS_LOOT[biome].uniques[0];
const source = bossSourceId(biome);
/** The legendaries a kill gave, set pieces left out (a boss's set table can roll a legendary piece of its set too) */
const legendaryIds = (drops: ReturnType<typeof generateLoot>['drops']) =>
	drops.flatMap((d) => (d.kind === 'gear' && d.item.rarity === 'legendary' && !ITEM_CATALOG[d.item.base]?.set ? [d.item.base] : []));
const pityKey = `${source}:unique`;

test('the first legendary is guaranteed: a boss with a unique table always gives it when the account asks for it', () => {
	assert.ok(unique, 'the forest boss has a unique');
	for (let seed = 1; seed <= 60; seed++) {
		const result = generateLoot({ sourceId: source, level: 25, firstLegendary: true }, mulberry32(seed));
		assert.deepEqual(legendaryIds(result.drops), [unique], `seed ${seed}`);
		assert.equal(result.pity[pityKey], 0, 'a drop resets the pity');
	}
	// without the flag it is the 5 % table it always was (and far from certain)
	const hits = Array.from({ length: 400 }, (_, i) => legendaryIds(generateLoot({ sourceId: source, level: 25 }, mulberry32(i + 1)).drops).length).filter(
		Boolean,
	).length;
	assert.ok(hits > 0 && hits < 100, `${hits} of 400`);
});

test('every boss has a unique of its own, and the first legendary is guaranteed from each (IDL-402)', () => {
	const seen = new Set<string>();
	for (const [b, def] of Object.entries(BOSS_LOOT)) {
		assert.equal(def.uniques.length, 1, `${b} has one unique`);
		assert.ok(!seen.has(def.uniques[0]), `${def.uniques[0]} belongs to one boss only`);
		seen.add(def.uniques[0]);
		const level = def.levels.min;
		for (let seed = 1; seed <= 10; seed++)
			assert.deepEqual(
				legendaryIds(generateLoot({ sourceId: bossSourceId(b), level, firstLegendary: true }, mulberry32(seed)).drops),
				def.uniques,
				`${b} seed ${seed}`,
			);
	}
});

test('a normal monster ignores the first-legendary guarantee (it has no unique table)', () => {
	for (let seed = 1; seed <= 20; seed++)
		assert.deepEqual(legendaryIds(generateLoot({ sourceId: 'monster_forest', level: 10, firstLegendary: true }, mulberry32(seed)).drops), []);
});

test('a unique the player holds never drops again, and the pity stays where it was', () => {
	for (let seed = 1; seed <= 60; seed++) {
		// the guarantee makes the table trigger every time: all of its items are held, so it can only give nothing
		const result = generateLoot({ sourceId: source, level: 25, firstLegendary: true, owned: [unique], pity: { [pityKey]: 4 } }, mulberry32(seed));
		assert.deepEqual(legendaryIds(result.drops), [], `seed ${seed}`);
		assert.equal(result.pity[pityKey], 4, 'a roll that found everything held neither resets nor counts a miss');
	}
	// a boss with a unique the player does not hold still gives it
	assert.deepEqual(legendaryIds(generateLoot({ sourceId: source, level: 25, firstLegendary: true, owned: ['some_other_item'] }, mulberry32(3)).drops), [
		unique,
	]);
});

test('a normal monster and a chest never give a legendary that is held', () => {
	const held = [...MONSTER_LEGENDARY_IDS];
	let given = 0;
	for (let seed = 1; seed <= 4000; seed++) {
		const monster = generateLoot({ sourceId: 'monster_plains', level: 30, owned: held }, mulberry32(seed));
		given += legendaryIds(monster.drops).filter((id) => held.includes(id)).length;
	}
	assert.equal(given, 0, 'no held legendary came from a monster');
	// the same roll without holding them does give some (the table is live), so the check above proves something
	let free = 0;
	for (let seed = 1; seed <= 4000; seed++) free += legendaryIds(generateLoot({ sourceId: 'monster_plains', level: 30 }, mulberry32(seed)).drops).length;
	assert.ok(free > 0, 'the table gives legendaries when none is held');
});

test('a chest never gives a legendary that is held either', () => {
	const seen = new Set<string>();
	for (let seed = 1; seed <= 20000; seed++)
		for (const id of legendaryIds(generateLoot({ sourceId: 'chest', castleLevel: 5 }, mulberry32(seed)).drops)) seen.add(id);
	assert.ok(seen.size > 0, 'the chest roll gives legendaries when none is held');
	for (let seed = 1; seed <= 20000; seed++)
		assert.deepEqual(legendaryIds(generateLoot({ sourceId: 'chest', castleLevel: 5, owned: [...seen] }, mulberry32(seed)).drops), [], `seed ${seed}`);
});

test('the counter is stored and read back tolerantly', () => {
	const stats = { ...readStats(null), legendaries: 2 };
	assert.equal(readStats(statsToJson(stats)).legendaries, 2);
	assert.equal('legendaries' in (statsToJson(readStats(null)) as Record<string, unknown>), false, 'absent while 0: an older row is unchanged');
	assert.equal(readStats({ legendaries: -3 }).legendaries, 0);
	assert.equal(readStats({ legendaries: 'x' }).legendaries, 0);
});

// ---- the server: payKill ------------------------------------------------------------------------------------------------------------------------

const SECRET = 'legendary-secret-0123456789';
const boss = Object.entries(MONSTERS).find(([, def]) => def.grade === 'boss' && def.spawn.biomes[0] === biome && !('retired' in def))![0];

const served = async (level: number) => {
	const base = honestGame();
	api().resetGame();
	growTo(12);
	const { repo, rows } = memoryRepo();
	const outcome = await acceptSave(repo, 'u', 'Z', encodeSave({ ...base }), 0, T0, false, null);
	assert.equal(outcome.kind, 'ok');
	const stored = rows.get('u')!;
	return { ...stored, summary: { ...stored.summary, level } };
};

const kill = (stored: Awaited<ReturnType<typeof served>>, legendaries: number, n = 1) => {
	const ledger = {
		...newLedger(T0),
		inv: inventoryFromCore(stored.core),
		stats: { ...readStats(null), legendaries },
		bank: { ...emptyBank(T0 / 1000), monsters: [{ n, at: T0 / 1000 - 60, kind: 'boss' as const, type: boss, lucky: false, spawnLevel: 25 }] },
	};
	return payKill(SECRET, 'u1', ledger as never, stored as never, n, T0 / 1000)!;
};

test('server: the first boss kill of a hero at level 15 gives a legendary and counts it; later kills are the plain table', async () => {
	const stored = await served(LEGENDARY_FIRST.minHeroLevel);
	const first = kill(stored, 0);
	assert.deepEqual(legendaryIds(first.payout.items), [unique]);
	assert.equal(first.ledger.stats.legendaries, 1);
	// the guarantee is for the first only: with one counted, the same kill is the 5 % table (not every seed gives one)
	const later = Array.from({ length: 30 }, (_, i) => kill(stored, 1, i + 1)).filter((r) => legendaryIds(r.payout.items).length > 0).length;
	assert.ok(later < 30, `${later} of 30`);
});

test('server: a hero below level 15 is not given the guarantee', async () => {
	const stored = await served(LEGENDARY_FIRST.minHeroLevel - 1);
	const gives = Array.from({ length: 30 }, (_, i) => kill(stored, 0, i + 1)).filter((r) => legendaryIds(r.payout.items).length > 0).length;
	assert.ok(gives < 30, `${gives} of 30`);
});

test('server: a normal monster never carries the guarantee', async () => {
	const stored = await served(30);
	for (let n = 1; n <= 20; n++) {
		const ledger = {
			...newLedger(T0),
			inv: inventoryFromCore(stored.core),
			bank: { ...emptyBank(T0 / 1000), monsters: [{ n, at: T0 / 1000 - 60, kind: 'normal' as const, lucky: false, spawnLevel: 12 }] },
		};
		const r = payKill(SECRET, 'u1', ledger as never, stored as never, n, T0 / 1000)!;
		assert.equal(r.ledger.stats.legendaries, legendaryIds(r.payout.items).length);
		assert.ok(legendaryIds(r.payout.items).length <= 1);
	}
});
