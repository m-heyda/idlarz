// IDL-434: the shadow flags for a map the biome rules could not have rolled: a tile of a biome the rebirth count has not opened, or nearer the castle than its biome's minimum distance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BIOME_RULES } from '../../src/config/biomeRules';
import { CASTLE_X, CASTLE_Y } from '../../src/config/castle';
import { encodeSave } from '../../src/lib/saveFormat';
import { acceptSave } from '../../src/lib/cloudSave/pipeline';
import { FLAG_POLICY, mapBiomeFlags } from '../../src/lib/cloudSave/verify';
import type { PersistedGame } from '../../src/lib/sanitizeSave';
import { setTile, type World } from '../../src/utils/world';
import type { BiomeType } from '../../src/types/game';
import { honestGame, memoryRepo, T0 } from '../audit/cheats';

/** `tiles` with an owned tile of `biome` `distance` tiles east of the castle. */
const ownTile = (tiles: World, biome: string, distance: number): World =>
	setTile(tiles, CASTLE_X + distance, CASTLE_Y, { biome: biome as BiomeType, isOwned: true });

test('an honest map raises neither flag', () => {
	const game = honestGame();
	assert.deepEqual(mapBiomeFlags(game.tiles, game.prestige.rebirths), []);
});

test('a rebirth biome on a run that has not opened it is biome_locked; enough rebirths make it legal', () => {
	const need = BIOME_RULES.unlockAfterRebirths.lava;
	const far = BIOME_RULES.minCastleDistance.lava + 1;
	const tiles = ownTile(honestGame().tiles, 'lava', far);
	assert.deepEqual(mapBiomeFlags(tiles, need - 1), ['biome_locked']);
	assert.deepEqual(mapBiomeFlags(tiles, need), []);
});

test('a gated biome nearer the castle than its minimum is biome_too_near, at its minimum it is fine', () => {
	const min = BIOME_RULES.minCastleDistance.tundra;
	const base = honestGame().tiles;
	assert.deepEqual(mapBiomeFlags(ownTile(base, 'tundra', min - 1), 0), ['biome_too_near']);
	assert.deepEqual(mapBiomeFlags(ownTile(base, 'tundra', min), 0), []);
});

test('a biome the previous save already held is not judged for distance (maps rolled before the rule), a first save is', () => {
	const tiles = ownTile(honestGame().tiles, 'swamp', 2);
	assert.deepEqual(mapBiomeFlags(tiles, 0), ['biome_too_near']);
	assert.deepEqual(mapBiomeFlags(tiles, 0, ['swamp']), []);
});

test('both flags only record', () => {
	assert.equal(FLAG_POLICY.biome_locked, 'flag');
	assert.equal(FLAG_POLICY.biome_too_near, 'flag');
});

test('through the pipeline: a forged lava tile next to the castle is accepted and flagged both ways', async () => {
	const { repo } = memoryRepo();
	const base: PersistedGame = honestGame();
	const forged = { ...base, tiles: ownTile(base.tiles, 'lava', 2) };
	const out = await acceptSave(repo, 'u', 'Z', encodeSave(forged), 0, T0, false, null);
	assert.equal(out.kind, 'ok');
	assert.ok(out.kind === 'ok' && out.flags.includes('biome_locked') && out.flags.includes('biome_too_near'));
	const honest = await acceptSave(memoryRepo().repo, 'u', 'Z', encodeSave(base), 0, T0, false, null);
	assert.ok(honest.kind === 'ok' && !honest.flags.includes('biome_locked') && !honest.flags.includes('biome_too_near'));
});
