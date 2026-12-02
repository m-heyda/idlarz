import test from 'node:test';
import assert from 'node:assert/strict';
import { api, freshGame, growTo, owned, setResources } from '../helpers';
import { CASTLE_X, CASTLE_Y } from '../../src/config/castle';
import { calculateTileCost } from '../../src/utils/game/costs';
import { economyTiles } from '../../src/utils/game/tiles';
import { BULK_SIZES, bulkSizeFrom, missingFor, nextBulkSize, regionCells, regionQuote } from '../../src/lib/tileRegion';
import { hasOwnedNeighbour, isOwnedAt, ownedCount, ownedRowMajor } from '../../src/utils/world';
import { tileDiscountOf } from '../../src/stores/game/economySlice';

// Bulk tile buying (0.9.11): a region costs exactly the sum of the sequential single prices, is all or nothing, keeps the land in one piece and the preview is what the click does.

const RICH = { gold: 1e15, wood: 1e15, stone: 1e15, coal: 1e15, food: 1e15, hide: 1e15, milk: 1e15, eggs: 1e15 };

/** An unowned tile with owned land on its west side: the click spot for a region that grows east */
const eastEdge = () => {
	const s = api();
	const placed = [...ownedRowMajor(s.tiles)].filter((p) => !isOwnedAt(s.tiles, p.x + 1, p.y));
	const edge = placed[placed.length - 1];
	return { x: edge.x + 1, y: edge.y };
};

test('the toggle cycles off, 3, 6, 9 and back; unknown stored sizes read as off', () => {
	assert.deepEqual(BULK_SIZES, [0, 3, 6, 9]);
	assert.equal(nextBulkSize(0), 3);
	assert.equal(nextBulkSize(9), 0);
	assert.equal(bulkSizeFrom('6'), 6);
	assert.equal(bulkSizeFrom('7'), 0);
	assert.equal(bulkSizeFrom(null), 0);
});

test('a region has at most size x size cells, all unowned, in one piece with the land, nearest first', () => {
	freshGame();
	growTo(60);
	const click = eastEdge();
	for (const size of [3, 6, 9]) {
		const cells = regionCells(api().tiles, click.x, click.y, size);
		assert.ok(cells.length >= 1 && cells.length <= size * size, `size ${size}: ${cells.length}`);
		assert.deepEqual(cells[0], click, 'the clicked tile first');
		assert.equal(new Set(cells.map((c) => `${c.x},${c.y}`)).size, cells.length, 'no repeats');
		// each cell touches the land or a cell bought before it
		const have = new Set<string>();
		for (const c of cells) {
			assert.ok(!isOwnedAt(api().tiles, c.x, c.y));
			const touches =
				hasOwnedNeighbour(api().tiles, c.x, c.y) ||
				[
					[1, 0],
					[-1, 0],
					[0, 1],
					[0, -1],
				].some(([dx, dy]) => have.has(`${c.x + dx},${c.y + dy}`));
			assert.ok(touches, `${c.x},${c.y} connects`);
			have.add(`${c.x},${c.y}`);
		}
	}
	// a tile that cannot be bought gives nothing
	assert.deepEqual(regionCells(api().tiles, CASTLE_X, CASTLE_Y, 3), []);
	assert.deepEqual(regionCells(api().tiles, CASTLE_X + 200, CASTLE_Y, 3), []);
});

test('the price of a region is the sum of the sequential prices and missingFor names what falls short', () => {
	const quote = regionQuote(500, 9, 12);
	let gold = 0;
	for (let i = 0; i < 9; i++) gold += calculateTileCost(500 + i, 12).gold;
	assert.equal(quote.bundle.gold, gold);
	assert.equal(quote.count, 9);
	assert.equal(regionQuote(500, 0, 0).bundle.gold, undefined);
	const have = { gold: gold - 5, wood: 1e18, stone: 1e18, coal: 1e18, food: 1e18, hide: 1e18, milk: 1e18, eggs: 1e18, xp: 0 } as never;
	assert.deepEqual(missingFor(have, { gold }), { gold: 5 });
	assert.equal(missingFor(have, { gold: gold - 5 }), null);
});

test('buyTileRegion charges exactly what the same tiles cost one by one, and the land is the same size', () => {
	freshGame();
	growTo(150);
	setResources(RICH);
	const click = eastEdge();
	const cells = regionCells(api().tiles, click.x, click.y, 6);
	assert.ok(cells.length > 1);
	const before = { ...api().resources };
	const n0 = economyTiles(api().tiles, api().freeTiles);
	const expected = regionQuote(n0, cells.length, tileDiscountOf(api())).bundle;
	const ownedBefore = owned();
	assert.equal(api().buyTileRegion(click.x, click.y, 6), cells.length);
	assert.equal(owned(), ownedBefore + cells.length);
	for (const [resource, amount] of Object.entries(expected)) {
		assert.equal(before[resource as keyof typeof before] - api().resources[resource as keyof typeof before], amount, resource);
	}
	assert.ok(api().resources.xp > before.xp, 'every tile gives XP');
	for (const c of cells) assert.ok(isOwnedAt(api().tiles, c.x, c.y));
	// the result is the same land as buying them one at a time at the same prices
	freshGame();
	growTo(150);
	setResources(RICH);
	const start = { ...api().resources };
	for (const c of cells) assert.equal(api().buyTile(c.x, c.y), true);
	for (const [resource, amount] of Object.entries(expected))
		assert.equal(start[resource as keyof typeof start] - api().resources[resource as keyof typeof start], amount, `${resource} (single buys)`);
});

test('a region that cannot be paid is all or nothing: nothing is bought and nothing is charged', () => {
	freshGame();
	growTo(150);
	const click = eastEdge();
	const cells = regionCells(api().tiles, click.x, click.y, 9);
	const n0 = economyTiles(api().tiles, api().freeTiles);
	const total = regionQuote(n0, cells.length, tileDiscountOf(api())).bundle.gold!;
	// enough for the first tile and a few more, but not the whole bundle
	setResources({ ...RICH, gold: total - 1 });
	const before = { ...api().resources };
	const tiles = ownedCount(api().tiles);
	assert.equal(api().buyTileRegion(click.x, click.y, 9), 0);
	assert.equal(ownedCount(api().tiles), tiles);
	assert.deepEqual(api().resources, before);
	// a 1-tile-short bundle is exactly the missing amount
	assert.deepEqual(missingFor(api().resources, { gold: total }), { gold: 1 });
	setResources({ ...RICH, gold: total });
	assert.equal(api().buyTileRegion(click.x, click.y, 9), cells.length);
});

test('bad clicks buy nothing', () => {
	freshGame();
	setResources(RICH);
	const n = owned();
	assert.equal(api().buyTileRegion(CASTLE_X, CASTLE_Y, 3), 0, 'already owned');
	assert.equal(api().buyTileRegion(CASTLE_X + 40, CASTLE_Y, 3), 0, 'not next to the land');
	assert.equal(api().buyTileRegion(1.5, 2, 3), 0);
	assert.equal(api().buyTileRegion(CASTLE_X + 2, CASTLE_Y, 0), 0);
	assert.equal(owned(), n);
});

test('an honest game that buys land in 3x3 regions passes the server net worth check', async () => {
	const { pickPersisted } = await import('../../src/lib/sanitizeSave');
	const { checkNetWorth } = await import('../../src/lib/cloudSave/netWorth');
	const { summarize } = await import('../../src/lib/cloudSave/summary');
	freshGame();
	api().resetGame();
	let regions = 0;
	for (let t = 0; t < 1200; t++) {
		api().tick(30_000);
		for (let buys = 0; buys < 3; buys++) {
			const s = api();
			const spot = [...ownedRowMajor(s.tiles)]
				.flatMap((p) => [
					[p.x + 1, p.y],
					[p.x, p.y + 1],
					[p.x - 1, p.y],
					[p.x, p.y - 1],
				])
				.find(([x, y]) => !isOwnedAt(s.tiles, x, y));
			if (!spot) break;
			if (api().buyTileRegion(spot[0], spot[1], 3) > 0) regions++;
			else break; // wait until the whole region can be paid
		}
	}
	assert.ok(regions >= 1, `${regions} regions bought`);
	const state = structuredClone(pickPersisted(api()));
	const check = checkNetWorth(state, summarize(state));
	assert.ok(check.ratio < 0.5, `ratio ${check.ratio}`);
});
