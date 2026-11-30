import test from 'node:test';
import assert from 'node:assert/strict';
import { api, freshGame, growTo } from '../helpers';
import { CASTLE_WARD } from '../../src/config/castle';
import { SPAWN_LIMIT } from '../../src/config/spawns';
import { castleLevelOf } from '../../src/lib/castleWard';
import { freeTiles, spawnCap } from '../../src/lib/spawnLimits';
import { emptyBank, siteKey, ticketCap, TICKET_CAP } from '../../src/lib/offline/tickets';
import { placeTickets } from '../../src/lib/offline/placement';
import { sealedRng } from '../../src/lib/offline/seal';
import { pickPersisted } from '../../src/lib/sanitizeSave';
import { summarize } from '../../src/lib/cloudSave/summary';
import { syntheticWorld } from '../../src/utils/worldGen';
import { biomeCount, EMPTY_WORLD } from '../../src/utils/world';

test('free tiles leave out the castle, lakes and (from the ward level) the ward', () => {
	const world = syntheticWorld(400, 3);
	const { owned, byBiome } = world.stats;
	assert.equal(freeTiles(world, 1), owned - (byBiome.castle ?? 0) - (byBiome.lake ?? 0));
	assert.equal(freeTiles(world, CASTLE_WARD.fromLevel), freeTiles(world, 1) - 8);
	assert.equal(freeTiles(world, 10), freeTiles(world, 1) - 80, 'the ward grows with the range: 9x9 less the castle at level 10');
	assert.equal(freeTiles(EMPTY_WORLD, 1), 0);
});

test('the cap is the share of free tiles, never below the minimum', () => {
	const world = syntheticWorld(1000, 5);
	assert.equal(spawnCap(world, 1), Math.floor(freeTiles(world, 1) * SPAWN_LIMIT.maxFraction));
	assert.equal(spawnCap(EMPTY_WORLD, 1), SPAWN_LIMIT.minAllowed);
	assert.ok(spawnCap(world, 1) > 100, 'a big map holds many more than the old fixed 8 + 5');
});

test('on a small map one monster and one chest can still both exist', () => {
	freshGame();
	growTo(5);
	assert.ok(spawnCap(api().tiles, castleLevelOf(api().tiles)) >= 2);
});

test('IDL-221: the server cap (from the save counts) equals the client cap for the same map, lakes included', () => {
	for (const [size, seed, castleLevel] of [
		[400, 3, 1],
		[1000, 5, 1],
		[1000, 5, CASTLE_WARD.fromLevel],
		[120, 9, 1],
	] as const) {
		const world = syntheticWorld(size, seed);
		const { owned } = world.stats;
		const lakes = biomeCount(world, 'lake');
		const server = ticketCap({ luck: 0, tilesOwned: owned, lakesOwned: lakes, castleLevel });
		const client = Math.min(TICKET_CAP, spawnCap(world, castleLevel));
		assert.equal(server, client, `size ${size} seed ${seed} castle ${castleLevel} (${lakes} lakes)`);
	}
	const lakey = syntheticWorld(400, 3);
	assert.ok(biomeCount(lakey, 'lake') > 0, 'the test map has lakes, otherwise it proves nothing');
});

test('IDL-221: the save summary counts the lakes the cap subtracts', () => {
	freshGame();
	growTo(40);
	const s = summarize(pickPersisted(api()));
	assert.equal(s.derived.lakesOwned, biomeCount(api().tiles, 'lake'));
});

test('IDL-135: a look at the map counts the free land from the real map, and the cap uses it while the look is of the land the save describes', () => {
	const castleLevel = 1;
	const world = syntheticWorld(400, 3);
	const lakes = biomeCount(world, 'lake');
	const { owned } = world.stats;
	const rebirths = 0;
	const key = siteKey({ tilesOwned: owned, castleLevel, rebirths });
	const looked = placeTickets(emptyBank(0), world, key, rebirths, (kind, n) => sealedRng('free-secret-0123456789abcd', 'u1', 1, kind, n));
	assert.equal(looked.sites!.free, freeTiles(world, castleLevel), 'the look counts what the browser counts');
	const ctx = { luck: 0, tilesOwned: owned, lakesOwned: lakes, castleLevel, rebirths };
	assert.equal(ticketCap(ctx, { ...looked, sitesKey: key }), ticketCap(ctx), 'the same land gives the same cap as the estimate');
	// a map the save's counts do not describe (the estimate would say 400 tiles of land) holds only what is really there
	const real = { sites: { monster: 5, boss: 1, free: 20 }, sitesKey: key };
	assert.equal(ticketCap(ctx, real), Math.max(SPAWN_LIMIT.minAllowed, Math.floor(20 * SPAWN_LIMIT.maxFraction)), 'the real count wins');
	// until the next look (the land changed) and for a row from before the count, the estimate holds
	assert.equal(ticketCap(ctx, { ...real, sitesKey: 'older' }), ticketCap(ctx), 'a look of other land is not used');
	assert.equal(ticketCap(ctx, { sites: { monster: 5, boss: 1 }, sitesKey: key }), ticketCap(ctx), 'a row without the count falls back to the estimate');
});
