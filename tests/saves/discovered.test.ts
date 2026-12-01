// IDL-87: the biomes an account has met (`discovered`): an additive, optional field of the save core that survives a rebirth, and the server's legal-by-map check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { biomesOnLand, readDiscovered, settleDiscovered, unlockedBy, withBiome, withLand } from '../../src/lib/discovery';
import { decodeSave, encodeSave } from '../../src/lib/saveFormat';
import { acceptSave } from '../../src/lib/cloudSave/pipeline';
import { FLAG_POLICY } from '../../src/lib/cloudSave/verify';
import { pickPersisted, type PersistedGame } from '../../src/lib/sanitizeSave';
import { EMPTY_WORLD, ownedEntries, patchTile } from '../../src/utils/world';
import { honestGame, memoryRepo, T0 } from '../audit/cheats';

/** The map of an honest game with one more owned tile of `biome` next to the castle area (a rebirth biome stands on the land only when it is placed like this). */
const withTileOf = (state: PersistedGame, biome: string): PersistedGame => {
	const { x, y } = ownedEntries(state.tiles).find((entry) => entry.tile.biome !== 'castle')!;
	return { ...state, tiles: patchTile(state.tiles, x, y, { biome }) };
};

const accept = (repo: ReturnType<typeof memoryRepo>['repo'], state: PersistedGame, baseRev: number, at: number) =>
	acceptSave(repo, 'u', 'Z', encodeSave(state), baseRev, at, false, null);

test('the reader keeps known live biomes once, in catalog order, and drops everything else', () => {
	assert.deepEqual(readDiscovered(['fields', 'jungle', 'jungle', 'castle', 'empty', 'nope', 7, null, 'constructor']), ['jungle', 'fields']);
	assert.deepEqual(readDiscovered(undefined), []);
	assert.deepEqual(readDiscovered('jungle'), []);
	assert.deepEqual(readDiscovered({ 0: 'jungle' }), []);
});

test('withBiome and withLand add what is new and hand back the same list when nothing is', () => {
	const list = ['jungle'];
	assert.equal(withBiome(list, 'jungle'), list);
	assert.equal(withBiome(list, 'castle'), list);
	assert.deepEqual(withBiome(list, 'fields'), ['jungle', 'fields']);
	assert.deepEqual(withBiome(undefined, 'fields'), ['fields']);
	const game = honestGame();
	const land = biomesOnLand(game.tiles);
	assert.deepEqual(withLand([], game.tiles), land);
	assert.equal(withLand(land, game.tiles), land);
});

test('a save without the field is read as nothing discovered, and writes no field', () => {
	const { discovered: _met, ...game } = honestGame(); // buying tiles in the store records the biomes met; an older save has no list
	void _met;
	assert.equal('discovered' in pickPersisted({ ...game, discovered: [] } as unknown as Parameters<typeof pickPersisted>[0]), false);
	const decoded = decodeSave(encodeSave(game, 1));
	assert.equal(decoded.ok, true);
	if (decoded.ok) assert.equal(decoded.state.discovered, undefined);
});

test('the list survives encoding and decoding', () => {
	const game = { ...honestGame(), discovered: ['jungle', 'fields'] };
	const decoded = decodeSave(encodeSave(game, 1));
	assert.equal(decoded.ok, true);
	if (decoded.ok) assert.deepEqual(decoded.state.discovered, ['jungle', 'fields']);
});

test('the server stores the list the map explains and flags a biome nothing explains', () => {
	const game = withTileOf(honestGame(), 'jungle');
	const verdict = settleDiscovered([], ['jungle', 'fields'], game.tiles);
	assert.ok(verdict.discovered.includes('jungle'));
	assert.deepEqual(verdict.discovered, biomesOnLand(game.tiles), 'the map explains the list, nothing else is in it');
	assert.deepEqual(verdict.illegal, ['fields']);
});

test('a rebirth that wiped the land keeps what the trusted list or the previous save held', () => {
	const bare = EMPTY_WORLD; // the map after a rebirth that has not bought a tile yet
	assert.deepEqual(settleDiscovered(['jungle'], ['jungle'], bare).discovered, ['jungle']);
	assert.deepEqual(settleDiscovered([], ['jungle'], bare, ['jungle']), { discovered: ['jungle'], illegal: [] });
	assert.deepEqual(settleDiscovered([], ['jungle'], bare, []), { discovered: [], illegal: ['jungle'] });
});

test('the flag only records: no flag refuses a save', () => {
	assert.equal(FLAG_POLICY.discovered_illegal, 'flag');
});

test('through the pipeline: a forged biome is left out and flagged, a real one is stored and kept through a rebirth', async () => {
	const { repo, rows } = memoryRepo();
	const base = honestGame();
	// a forged claim on a map without that biome
	const forged = await accept(repo, { ...base, discovered: ['battlefield'] }, 0, T0);
	assert.equal(forged.kind, 'ok');
	assert.ok(forged.kind === 'ok' && forged.flags.includes('discovered_illegal'));
	assert.equal((rows.get('u')!.core as { discovered?: string[] }).discovered?.includes('battlefield') ?? false, false);
	// a biome bought for real is stored, with no flag
	const bought = withTileOf({ ...base, playSeconds: base.playSeconds + 30 }, 'jungle');
	const real = await accept(repo, { ...bought, discovered: ['jungle'] }, 1, T0 + 30_000);
	assert.equal(real.kind, 'ok');
	assert.ok(real.kind === 'ok' && !real.flags.includes('discovered_illegal'));
	assert.ok((rows.get('u')!.core as { discovered?: string[] }).discovered?.includes('jungle'));
	// the map is gone (as after a rebirth) but the stored list is the trusted record: the list stays and nothing is flagged
	const wiped = { ...base, playSeconds: bought.playSeconds + 30, discovered: ['jungle'] };
	const after = await accept(repo, wiped, 2, T0 + 60_000);
	assert.equal(after.kind, 'ok');
	assert.ok(after.kind === 'ok' && !after.flags.includes('discovered_illegal'));
	assert.ok((rows.get('u')!.core as { discovered?: string[] }).discovered?.includes('jungle'));
});

test('a first upload is judged by the rebirth count: it can have met what its rebirths unlock, no more', () => {
	assert.ok(!unlockedBy(0).includes('jungle'));
	assert.ok(unlockedBy(1).includes('jungle') && !unlockedBy(1).includes('fields'));
	assert.ok(unlockedBy(5).includes('battlefield'));
	const bare = EMPTY_WORLD;
	assert.deepEqual(settleDiscovered([], ['jungle', 'fields'], bare, [], unlockedBy(1)), { discovered: ['jungle'], illegal: ['fields'] });
});
