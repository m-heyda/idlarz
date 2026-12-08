import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { api, freshGame, growTo, patchTileAt, setResources, tileAt, store } from '../helpers';
import { BUILDING_RULES, BUILDINGS_FLAG } from '../../src/config/buildings';
import { BUILDINGS, buildingDef, buildingsOfBiome, fitsBiome } from '../../src/catalog/buildings';
import { idolEconomy } from '../../src/lib/idolEconomy';
import { BIOMES } from '../../src/config/biomes';
import { RESOURCES } from '../../src/catalog/resources';
import { CASTLE_X, CASTLE_Y } from '../../src/config/castle';
import { MAX_CATCHUP_SEC } from '../../src/config/economy';
import {
	buildingLevelCap,
	maxLevelOf,
	buildingLevelCost,
	builderBusy,
	builderCount,
	buildingUpgradeDuration,
	builtBuildings,
	completeUpgrade,
	producerBonus,
	producerOutput,
	extractorOutput,
	buildingOutput,
	buildProblem,
	copiesAllowed,
} from '../../src/lib/buildings';
import { limitOf } from '../../src/lib/limits';
import { gemCraftOf } from '../../src/config/gemShop';
import { buildingMenuItems } from '../../src/lib/buildingMenu';
import { calculateResourceRates } from '../../src/utils/game/income';
import { decodeSave, encodeSave, packBody, unpackBody } from '../../src/lib/saveFormat';
import { pickPersisted, sanitizeSave } from '../../src/lib/sanitizeSave';
import { summarize } from '../../src/lib/cloudSave/summary';
import { verifyTransition } from '../../src/lib/cloudSave/verify';
import { checkNetWorth, minimumSpend } from '../../src/lib/cloudSave/netWorth';
import { patchTile } from '../../src/utils/world';

/** Runs `fn` with the building system switched on, and puts the flag back. */
const withFlag = <T>(enabled: boolean, fn: () => T): T => {
	const was = BUILDINGS_FLAG.enabled;
	BUILDINGS_FLAG.enabled = enabled;
	try {
		return fn();
	} finally {
		BUILDINGS_FLAG.enabled = was;
	}
};
const withBuildings = <T>(fn: () => T): T => withFlag(true, fn);
const withoutBuildings = <T>(fn: () => T): T => withFlag(false, fn);

const RICH = { gold: 1e15, wood: 1e15, stone: 1e15, coal: 1e15, food: 1e15, hide: 1e15 };

/** A game with ten tiles where `n` of them (not the castle) are made `biome`; returns their positions. */
const gameWith = (biome: string, n = 1, castleLevel = 1) => {
	freshGame();
	growTo(12);
	const spots: { x: number; y: number }[] = [];
	for (let y = CASTLE_Y - 6; y <= CASTLE_Y + 6 && spots.length < n; y++)
		for (let x = CASTLE_X - 6; x <= CASTLE_X + 6 && spots.length < n; x++) {
			const t = tileAt(api().tiles, x, y);
			if (t.isOwned && t.biome !== 'castle') spots.push({ x, y });
		}
	assert.equal(spots.length, n);
	for (const s of spots) patchTileAt(s.x, s.y, { biome: biome as never, hasChest: false });
	store.setState((s) => ({ tiles: patchTile(s.tiles, CASTLE_X, CASTLE_Y, { level: castleLevel }), monsters: [] }));
	setResources(RICH);
	return spots;
};

test('the flag ships on (owner decision: live on merge)', () => {
	assert.equal(BUILDINGS_FLAG.enabled, true);
});

test('the catalog: a Producer and an Extractor for each of the thirteen biomes, with real art', () => {
	const homes = ['battlefield', 'blight', 'coast', 'fields', 'forest', 'hills', 'jungle', 'lake', 'lava', 'orchard', 'plains', 'swamp', 'tundra'];
	assert.equal(BUILDINGS.length, 26 + 13 + 6, 'thirteen Producers, thirteen Extractors, the thirteen Idols and six general buildings');
	assert.equal(new Set(BUILDINGS.map((b) => b.id)).size, BUILDINGS.length);
	for (const kind of ['producer', 'extractor'] as const)
		assert.deepEqual(
			BUILDINGS.filter((b) => b.kind === kind)
				.map((b) => b.biome)
				.sort(),
			homes,
		);
	for (const b of BUILDINGS) {
		assert.ok(b.kind === 'general' || BIOMES[b.biome], b.id);
		if (b.kind === 'idol' || b.kind === 'general') assert.equal(b.produces.length, 0, `${b.id} makes nothing`);
		else if (b.kind === 'producer')
			for (const key of b.produces)
				assert.ok((BIOMES[b.biome].resourceGeneration as Record<string, number>)[key] > 0, `${b.id} makes ${key}, which its biome does not`);
		else {
			assert.equal(b.produces.length, 1, `${b.id} makes exactly one extract`);
			assert.equal((RESOURCES[b.produces[0]] as { tier?: string }).tier, 't3', `${b.id} makes a T3 material`);
		}
		const file = decodeURIComponent(b.art).replace(/^\//, '');
		assert.ok(existsSync(join(process.cwd(), 'public', file)), `${b.id}: ${file}`);
		assert.equal(buildingDef(b.id), b);
	}
	// the thirteen extracts are the T3 materials of the thirteen biomes, each made by one Extractor
	assert.deepEqual(
		BUILDINGS.filter((b) => b.kind === 'extractor')
			.map((b) => b.produces[0])
			.sort(),
		['corruptedCore', 'dye', 'frostshard', 'herbs', 'ironOre', 'magmaShard', 'pearls', 'royalJelly', 'salt', 'sap', 'scrapSteel', 'spores', 'venom'],
	);
	assert.equal(buildingsOfBiome('forest').length, 9, 'Producer, Extractor, Idol and the six general buildings');
	assert.equal(buildingsOfBiome('lake').length, 3, 'no general building on water');
	assert.equal(buildingsOfBiome('castle').length, 0);
});

test('the Producer grows +2 % per owned tile of its biome, capped at +100 %', () => {
	assert.equal(producerBonus(0), 0);
	assert.ok(Math.abs(producerBonus(10) - 0.2) < 1e-12);
	assert.equal(producerBonus(50), 1);
	assert.equal(producerBonus(5000), 1);
	const def = buildingDef('lumberyard')!;
	const base = producerOutput(def, 1, 0).wood!;
	// 15 tiles' worth of the forest rate (0.3 x 1.3 yield scale)
	assert.ok(Math.abs(base - 15 * 0.3 * 1.3) < 1e-9);
	assert.ok(Math.abs(producerOutput(def, 1, 25).wood! - base * 1.5) < 1e-9);
	// +50 % of the level 1 output per level above 1
	assert.ok(Math.abs(producerOutput(def, 3, 0).wood! - base * 2) < 1e-9);
});

test('levels are gated by min(5, castle level); timers are 10 min, 45 min, 3 h, 8 h', () => {
	assert.deepEqual(
		[1, 2, 3, 5, 6, 10].map((castle) => buildingLevelCap(castle)),
		[1, 2, 3, 5, 5, 5],
	);
	// Master Masonry raises the building cap; the castle level still gates each level
	assert.deepEqual(
		[3, 6, 10].map((castle) => buildingLevelCap(castle, 10)),
		[3, 6, 10],
	);
	assert.equal(buildingLevelCap(15, 99), 15, 'never above the hard ceiling');
	// the top level a building can reach does not look at the castle at all
	const producer = BUILDINGS.find((b) => b.kind === 'producer');
	const idol = BUILDINGS.find((b) => b.kind === 'idol');
	assert.equal(maxLevelOf(producer, 5, 5), 5);
	assert.equal(maxLevelOf(producer, 5, 8), 8);
	assert.equal(maxLevelOf(producer, 5, 99), 15, 'a producer never passes its hard limit');
	assert.equal(maxLevelOf(idol, 8, 5), 8);
	assert.deepEqual(BUILDING_RULES.durationsSec, [600, 2700, 10800, 28800]);
	assert.deepEqual(
		[1, 2, 3, 4].map((l) => buildingUpgradeDuration(l)),
		[600, 2700, 10800, 28800],
	);
	// Mason's Guild shortens a building's timer 5% per level, Shrine Keepers an Idol's, Master Builders the castle's: each only its own
	assert.equal(buildingUpgradeDuration(1, { ...api().prestige, upgrades: { buildtime: 2 } }), 540);
	assert.equal(buildingUpgradeDuration(1, { ...api().prestige, upgrades: { idoltime: 2 } }, 0, 'idol'), 3240, 'an Idol level 2 takes 1 h, less 10 %');
	assert.equal(buildingUpgradeDuration(1, { ...api().prestige, upgrades: { idoltime: 2 } }), 600, 'a Producer does not take the Idol upgrade');
	assert.equal(buildingUpgradeDuration(1, { ...api().prestige, upgrades: { builders: 2 } }), 600, 'the castle upgrade does not shorten a building');
});

test('prices: x2 per level on the price of 14 tiles', () => {
	const one = buildingLevelCost(1, 100);
	const two = buildingLevelCost(2, 100);
	assert.ok(one.gold! > 0);
	assert.ok(Math.abs(two.gold! / one.gold! - 2) < 0.01);
	// counted to at most 300 tiles
	assert.deepEqual(buildingLevelCost(1, 300), buildingLevelCost(1, 99999));
});

test('with the flag off every action refuses and nothing changes', () => {
	withoutBuildings(() => {
		const [spot] = gameWith('forest');
		const before = api().tiles;
		assert.equal(api().buildBuilding(spot.x, spot.y, 'lumberyard'), false);
		assert.equal(api().tiles, before);
		assert.deepEqual(api().buildingUpgrades, []);
	});
});

test('build: right biome only, one of each type, no chest or monster, and the price is paid', () => {
	withBuildings(() => {
		const [a, b, c] = gameWith('forest', 3);
		const gold = api().resources.gold;
		assert.equal(api().buildBuilding(a.x, a.y, 'granary'), false, 'a granary needs plains');
		assert.equal(api().buildBuilding(a.x, a.y, 'nope'), false);
		assert.equal(api().buildBuilding(CASTLE_X, CASTLE_Y, 'lumberyard'), false, 'not on the castle');
		patchTileAt(c.x, c.y, { hasChest: true });
		assert.equal(api().buildBuilding(c.x, c.y, 'lumberyard'), false, 'not on a chest');
		patchTileAt(c.x, c.y, { hasChest: false });
		store.setState({ monsters: [{ id: 1, type: 'thistleBoar', x: c.x, y: c.y, level: 1 } as never] });
		assert.equal(api().buildBuilding(c.x, c.y, 'lumberyard'), false, 'not under a monster');
		store.setState({ monsters: [] });

		assert.equal(api().buildBuilding(a.x, a.y, 'lumberyard'), true);
		assert.ok(api().resources.gold < gold);
		assert.equal(tileAt(api().tiles, a.x, a.y).building, 'lumberyard');
		assert.equal(tileAt(api().tiles, a.x, a.y).buildingLevel, 1);
		assert.equal(api().buildBuilding(b.x, b.y, 'lumberyard'), false, 'one of each type per map');
		assert.equal(api().buildBuilding(a.x, a.y, 'lumberyard'), false, 'the tile is taken');
		assert.equal(builtBuildings(api().tiles).length, 1);
	});
});

test('build: refused when it cannot be paid', () => {
	withBuildings(() => {
		const [a] = gameWith('forest');
		setResources({ gold: 0 });
		assert.equal(api().buildBuilding(a.x, a.y, 'lumberyard'), false);
	});
});

test('a Producer adds its output to the income (once the flag is on) and the flag-off income ignores it', () => {
	const spots = gameWith('forest', 3);
	const [a] = spots;
	// the world is random: any other forest among the ten tiles would make the base income so big that a Producer cannot double it. Make every other tile plains.
	for (let y = CASTLE_Y - 6; y <= CASTLE_Y + 6; y++)
		for (let x = CASTLE_X - 6; x <= CASTLE_X + 6; x++) {
			const t = tileAt(api().tiles, x, y);
			if (t.isOwned && t.biome !== 'castle' && !spots.some((p) => p.x === x && p.y === y)) patchTileAt(x, y, { biome: 'plains' });
		}
	const rates = () => calculateResourceRates(api().tiles, api().characterStats, api().farmLevels, api().prestige).total.wood;
	const off = rates();
	withBuildings(() => {
		assert.equal(api().buildBuilding(a.x, a.y, 'lumberyard'), true);
		assert.ok(api().resourceRates.total.wood > off * 2, 'the store recomputes the rates');
		assert.equal(api().resourceRates.total.wood, rates());
	});
	withoutBuildings(() => assert.equal(rates(), off, 'flag off: the building on the tile makes nothing'));
});

test('a monster standing on a building blocks its upgrade and its menu entry until it is defeated', () => {
	withBuildings(() => {
		const [a] = gameWith('forest', 1, 1);
		assert.equal(api().buildBuilding(a.x, a.y, 'lumberyard'), true);
		store.setState((s) => ({ tiles: patchTile(s.tiles, CASTLE_X, CASTLE_Y, { level: 3 }) }));
		assert.ok(buildingMenuItems(store, a.x, a.y).length > 0, 'no monster: the menu offers the building');
		store.setState({ monsters: [{ id: 1, type: 'thistleBoar', x: a.x, y: a.y, level: 1 } as never] });
		assert.equal(api().upgradeBuilding(a.x, a.y), false, 'no upgrade under a monster');
		assert.deepEqual(api().buildingUpgrades, []);
		assert.deepEqual(buildingMenuItems(store, a.x, a.y), [], 'no menu entries under a monster');
		store.setState({ monsters: [] });
		assert.equal(api().upgradeBuilding(a.x, a.y), true, 'defeated: the building works again');
	});
});

test('upgrading: gated by the castle level, paid now, one timer shared with the castle, the level lands when the timer ends', () => {
	withBuildings(() => {
		const [a] = gameWith('forest', 1, 1);
		assert.equal(api().buildBuilding(a.x, a.y, 'lumberyard'), true);
		assert.equal(api().upgradeBuilding(a.x, a.y), false, 'castle level 1 allows building level 1 only');
		store.setState((s) => ({ tiles: patchTile(s.tiles, CASTLE_X, CASTLE_Y, { level: 3 }) }));
		const gold = api().resources.gold;
		assert.equal(api().upgradeBuilding(a.x, a.y), true);
		assert.ok(api().resources.gold < gold);
		assert.deepEqual(api().buildingUpgrades, [{ x: a.x, y: a.y, toLevel: 2, remainingSec: 600, building: 'lumberyard' }]);
		assert.equal(tileAt(api().tiles, a.x, a.y).buildingLevel, 1, 'not yet');
		// the builder is taken
		assert.equal(api().upgradeBuilding(a.x, a.y), false);
		assert.equal(api().upgradeCastle(), false, 'the castle waits for the building');
		const before = api().resourceRates.total.wood;
		for (let t = 0; t < 700; t += 10) api().tick(10_000);
		assert.deepEqual(api().buildingUpgrades, []);
		assert.equal(tileAt(api().tiles, a.x, a.y).buildingLevel, 2);
		assert.ok(api().resourceRates.total.wood > before, 'the new level makes more');
		// and now the castle can take the builder, which blocks the building
		setResources(RICH);
		assert.equal(api().upgradeCastle(), true);
		assert.equal(api().upgradeBuilding(a.x, a.y), false);
	});
});

test('builders: 1 for everyone, +1 per level of the Gem shop Additional builder (up to 3); the castle takes a builder like a building does', () => {
	withBuildings(() => {
		assert.equal(builderCount(), 1);
		assert.equal(builderCount({ gemBuilders: 1 }), 2);
		assert.equal(builderCount({ gemBuilders: 3 }), 4);
		assert.equal(builderCount({ gemBuilders: 9 }), 4, 'the Gem shop gives three at most, whatever a forged number says');
		const [a, b] = gameWith('forest', 2, 5);
		assert.equal(api().buildBuilding(a.x, a.y, 'lumberyard'), true);
		assert.equal(api().buildBuilding(b.x, b.y, 'saptapper'), true);
		assert.equal(api().upgradeBuilding(a.x, a.y), true);
		assert.equal(api().upgradeBuilding(b.x, b.y), false, 'one builder: the second building waits');
		assert.match(builderBusy({ castleUpgrade: null, buildingUpgrades: api().buildingUpgrades, builders: 1 }) ?? '', /busy/);

		// Builder #2: the second upgrade runs beside the first
		store.setState({ gemBuilders: 1 });
		assert.equal(api().upgradeBuilding(b.x, b.y), true);
		assert.equal(api().buildingUpgrades.length, 2);
		assert.equal(api().upgradeCastle(), false, 'both builders are at work: the castle waits too');
		assert.match(builderBusy({ castleUpgrade: null, buildingUpgrades: api().buildingUpgrades, builders: 2 }) ?? '', /All builders are busy/);
		// they run side by side and each lands its level
		for (let t = 0; t < 700; t += 10) api().tick(10_000);
		assert.deepEqual(api().buildingUpgrades, []);
		assert.equal(tileAt(api().tiles, a.x, a.y).buildingLevel, 2);
		assert.equal(tileAt(api().tiles, b.x, b.y).buildingLevel, 2);

		// a castle upgrade and a building upgrade at once (a Producer's third level also eats a little sap, BUILDING_RULES.t3Costs)
		setResources({ ...RICH, sap: 10_000 });
		assert.equal(api().upgradeCastle(), true);
		assert.equal(api().upgradeBuilding(a.x, a.y), true);
		assert.equal(api().upgradeBuilding(b.x, b.y), false, 'the castle holds the other builder');
		// a rebirth keeps the builder: it belongs to the account
		assert.equal(api().gemBuilders, 1);
	});
});

test('the save keeps several timers; a save from before holds one `buildingUpgrade`, which still loads', () => {
	withBuildings(() => {
		const [a, b] = gameWith('forest', 2, 5);
		api().buildBuilding(a.x, a.y, 'lumberyard');
		api().buildBuilding(b.x, b.y, 'saptapper');
		store.setState({ gemBuilders: 1 });
		api().upgradeBuilding(a.x, a.y);
		api().upgradeBuilding(b.x, b.y);
		const back = decodeSave(encodeSave(pickPersisted(api())));
		assert.ok(back.ok, back.ok ? '' : back.reason);
		if (!back.ok) return;
		assert.equal(back.state.buildingUpgrades?.length, 2);
		// the old shape: one `buildingUpgrade` object becomes a list of one (the reader is tolerant, no schema bump)
		const body = { ...packBody(pickPersisted(api())) } as Record<string, unknown>;
		delete body.buildingUpgrades;
		body.buildingUpgrade = { x: a.x, y: a.y, toLevel: 2, remainingSec: 300 };
		const unpacked = unpackBody(body as never);
		assert.ok('raw' in unpacked);
		if (!('raw' in unpacked)) return;
		const old = sanitizeSave(unpacked.raw);
		assert.ok(old.ok, old.ok ? '' : old.reason);
		if (old.ok) assert.deepEqual(old.state.buildingUpgrades, [{ x: a.x, y: a.y, toLevel: 2, remainingSec: 300, building: 'lumberyard' }]);
	});
});

test('the server allows two timers only with the second builder from the Gem shop (timer_jump)', () => {
	withBuildings(() => {
		const [a, b] = gameWith('forest', 2, 5);
		api().buildBuilding(a.x, a.y, 'lumberyard');
		api().buildBuilding(b.x, b.y, 'saptapper');
		const first = summarize(pickPersisted(api()));
		store.setState({ gemBuilders: 1 });
		api().upgradeBuilding(a.x, a.y);
		api().upgradeBuilding(b.x, b.y);
		const two = summarize(pickPersisted(api()));
		assert.equal(two.derived.buildingUpgrades?.length, 2);
		const T0 = 1_000_000;
		const flags = (gem: number) => verifyTransition({ summary: first, serverSavedAt: T0 }, two, T0 + 5000, undefined, {}, gem);
		assert.equal(flags(0).includes('timer_jump'), true, 'two timers with one builder');
		assert.equal(flags(1).includes('timer_jump'), false, 'Builder #2 bought');
		// an older stored row with the single `buildingUpgrade` is read as a list of one
		const oldRow = { ...first, derived: { ...first.derived, buildingUpgrades: undefined, buildingUpgrade: { x: a.x, y: a.y, toLevel: 2, remainingSec: 600 } } };
		assert.equal(
			verifyTransition({ summary: oldRow, serverSavedAt: T0 }, summarize(pickPersisted(api())), T0 + 5000, undefined, {}, 1).includes('timer_jump'),
			false,
		);
	});
});

test('a first Idol build is a timer on an empty tile: 30 min, the building appears when it ends, and it survives the save', () => {
	withBuildings(() => {
		const [a] = gameWith('forest', 1, 5);
		assert.equal(api().buildBuilding(a.x, a.y, 'idol_forest'), true);
		assert.equal(api().buildBuilding(a.x, a.y, 'idol_forest'), false, 'not twice on the tile');
		assert.equal(tileAt(api().tiles, a.x, a.y).building, undefined);
		const job = api().buildingUpgrades[0];
		assert.deepEqual(job, { x: a.x, y: a.y, toLevel: 1, remainingSec: 1800, building: 'idol_forest' });
		const back = decodeSave(encodeSave(pickPersisted(api())));
		assert.ok(back.ok, back.ok ? '' : back.reason);
		if (back.ok) assert.deepEqual(back.state.buildingUpgrades, [job]);
		const done = completeUpgrade(api().tiles, {}, job);
		assert.equal(tileAt(done.tiles, a.x, a.y).building, 'idol_forest');
		assert.equal(done.idolLevels.forest, 1);
	});
});

test('the timer runs at most one tick catch-up per call, like the castle', () => {
	withBuildings(() => {
		const [a] = gameWith('forest', 1, 5);
		api().buildBuilding(a.x, a.y, 'lumberyard');
		api().upgradeBuilding(a.x, a.y);
		api().tick(1e9); // a huge delta is bounded
		const left = api().buildingUpgrades[0];
		assert.ok(left === null || left.remainingSec > 0);
		assert.ok(MAX_CATCHUP_SEC >= 1);
	});
});

test('the save round trip keeps buildings and the running upgrade; invalid ones are dropped', () => {
	withBuildings(() => {
		const [a, b] = gameWith('forest', 2, 3);
		api().buildBuilding(a.x, a.y, 'lumberyard');
		api().upgradeBuilding(a.x, a.y);
		api().tick(60_000);
		const text = encodeSave(pickPersisted(api()));
		const back = decodeSave(text);
		assert.ok(back.ok, back.ok ? '' : back.reason);
		if (!back.ok) return;
		assert.equal(tileAt(back.state.tiles, a.x, a.y).building, 'lumberyard');
		assert.equal(back.state.buildingUpgrades?.[0]?.toLevel, 2);
		assert.equal(Math.round(back.state.buildingUpgrades![0].remainingSec), 540);

		// a building that cannot be valid is dropped, never a reason to refuse the save: wrong biome, a fifth of its type, a level the castle does not allow
		const loads = (tiles: typeof wrongBiome) => {
			const r = decodeSave(encodeSave({ ...pickPersisted(api()), tiles }));
			assert.ok(r.ok, r.ok ? '' : r.reason);
			return r.ok ? r.state : null;
		};
		const wrongBiome = patchTile(api().tiles, b.x, b.y, { building: 'granary' });
		assert.equal(tileAt(loads(wrongBiome)!.tiles, b.x, b.y).building, undefined);
		const twice = patchTile(api().tiles, b.x, b.y, { building: 'lumberyard' });
		const twiceState = loads(twice)!;
		assert.equal(
			builtBuildings(twiceState.tiles).length,
			2,
			'two of a type survive (a save may hold up to HARD_LIMITS.buildingCopies; the build rule enforces what the account owns)',
		);
		const tooHigh = patchTile(api().tiles, a.x, a.y, { buildingLevel: 5 });
		const high = loads(tooHigh)!;
		assert.equal(tileAt(high.tiles, a.x, a.y).building, undefined, 'castle level 3 does not allow level 5');
		assert.deepEqual(high.buildingUpgrades, [], 'and the upgrade that belonged to it goes too');
	});
});

test('a save written with the flag on still loads with it off, minus its buildings', () => {
	let text = '';
	let rates = 0;
	withBuildings(() => {
		const [a] = gameWith('forest', 2, 3);
		api().buildBuilding(a.x, a.y, 'lumberyard');
		api().upgradeBuilding(a.x, a.y);
		text = encodeSave(pickPersisted(api()));
		rates = api().resourceRates.total.wood;
		assert.ok(rates > 0);
	});
	withoutBuildings(() => {
		const back = decodeSave(text);
		assert.ok(back.ok, back.ok ? '' : back.reason);
		if (!back.ok) return;
		assert.equal(builtBuildings(back.state.tiles).length, 0);
		assert.equal('buildingUpgrades' in back.state, false);
	});
});

test('the server derives the buildings and judges their timer (timer_jump)', () => {
	withBuildings(() => {
		const [a] = gameWith('forest', 1, 3);
		api().buildBuilding(a.x, a.y, 'lumberyard');
		const first = summarize(pickPersisted(api()));
		assert.deepEqual(first.derived.buildings, { lumberyard: 1 });
		assert.deepEqual(first.derived.buildingUpgrades, []);
		const snapshot = (summary: typeof first, at: number) => ({ summary, serverSavedAt: at });
		const T0 = 1_000_000;

		// an honest upgrade: started in one save, the level lands in a later one after the timer ran
		api().upgradeBuilding(a.x, a.y);
		const running = summarize(pickPersisted(api()));
		assert.equal(verifyTransition(snapshot(first, T0), running, T0 + 5000).includes('timer_jump'), false);
		for (let t = 0; t < 700; t += 10) api().tick(10_000);
		const done = summarize(pickPersisted(api()));
		assert.equal(done.derived.buildings?.lumberyard, 2);
		assert.equal(verifyTransition(snapshot(running, T0), done, T0 + 700_000).includes('timer_jump'), false);

		// a level with no timer behind it, or one that was not given the time, is a jump
		assert.equal(verifyTransition(snapshot(first, T0), done, T0 + 5000).includes('timer_jump'), true);
		assert.equal(verifyTransition(snapshot(running, T0), done, T0 + 5000).includes('timer_jump'), true);
		// a building born above level 1 is a jump too
		const forged = { ...first, derived: { ...first.derived, buildings: { lumberyard: 1, granary: 3 } } };
		assert.equal(verifyTransition(snapshot(first, T0), forged, T0 + 1000).includes('timer_jump'), true);
		// a timer that ran faster than the clock
		const faster = { ...running, derived: { ...running.derived, buildingUpgrades: [{ ...running.derived.buildingUpgrades![0], remainingSec: 0.5 }] } };
		assert.equal(verifyTransition(snapshot(running, T0), faster, T0 + 1000).includes('timer_jump'), true);
	});
});

test('flag off: the server never raises timer_jump and the summary carries no building keys', () => {
	withoutBuildings(() => {
		freshGame();
		const first = summarize(pickPersisted(api()));
		assert.equal('buildings' in first.derived, false);
		assert.equal('buildingUpgrades' in first.derived, false);
		const forged = { ...first, derived: { ...first.derived, buildings: { lumberyard: 5 } } };
		assert.equal(verifyTransition({ summary: first, serverSavedAt: 0 }, forged, 1000).includes('timer_jump'), false);
	});
});

test('saves from before the building system load with the flag on, and old ones with it off', () => {
	freshGame();
	growTo(8);
	const state = pickPersisted(api());
	const text = withoutBuildings(() => encodeSave(state));
	assert.ok(decodeSave(text).ok, 'a flag-off save loads with the flag on');
	const on = decodeSave(withBuildings(() => encodeSave(state)));
	assert.ok(on.ok);
	if (on.ok) assert.deepEqual(on.state.buildingUpgrades, []);
});

test('net worth: buildings add a gold floor, only while the system is on', () => {
	withBuildings(() => {
		const [a] = gameWith('forest', 1, 3);
		const state = pickPersisted(api());
		const without = minimumSpend(state);
		api().buildBuilding(a.x, a.y, 'lumberyard');
		patchTileAt(a.x, a.y, { buildingLevel: 3 });
		const withBuilding = minimumSpend(pickPersisted(api()));
		assert.ok(withBuilding > without);
		const check = checkNetWorth(pickPersisted(api()), summarize(pickPersisted(api())));
		assert.ok(check.required > 0);
	});
});

test('an Extractor makes 0.3 of its T3 material per second at level 1, +40 % per level, and grows with its biome like the Producer', () => {
	const def = buildingDef('saptapper')!;
	assert.deepEqual(extractorOutput(def, 1, 0), { sap: 0.3 });
	assert.ok(Math.abs(extractorOutput(def, 3, 0).sap! - 0.3 * 1.8) < 1e-12);
	assert.ok(Math.abs(extractorOutput(def, 1, 25).sap! - 0.3 * 1.5) < 1e-12);
	assert.deepEqual(buildingOutput(def, 2, 0), extractorOutput(def, 2, 0));
	assert.deepEqual(buildingOutput(buildingDef('lumberyard')!, 2, 0), producerOutput(buildingDef('lumberyard')!, 2, 0));
});

test('build an Extractor: beside the Producer of its biome, one of each type, T3 income appears in the rates and nowhere else', () => {
	withBuildings(() => {
		const [a, b] = gameWith('forest', 2, 3);
		assert.equal(api().resourceRates.total.sap, 0);
		assert.equal(api().buildBuilding(a.x, a.y, 'saptapper'), true);
		assert.equal(api().buildBuilding(b.x, b.y, 'lumberyard'), true, 'the Producer of the same biome stands beside it');
		const sap = api().resourceRates.total.sap;
		assert.ok(sap > 0.3, 'the castle modifier and the biome size count');
		assert.equal(api().resourceRates.total.wood > 0, true);
		assert.equal(api().buildBuilding(b.x, b.y, 'saptapper'), false, 'one of each type');
		// the level step follows the same timer, gate and shared builder as the Producer
		assert.equal(api().upgradeBuilding(a.x, a.y), true);
		assert.equal(api().upgradeBuilding(b.x, b.y), false, 'one builder');
		for (let t = 0; t < 700; t += 10) api().tick(10_000);
		assert.ok(api().resourceRates.total.sap > sap, 'level 2 makes more');
		// the stock grows with the tick and the merchant has no price for it
		const before = api().resources.sap;
		api().tick(10_000);
		assert.ok(api().resources.sap > before);
	});
});

test('the Extractors save, load and are judged like the Producers (the T3 stock is an optional resource key)', () => {
	withBuildings(() => {
		const [a] = gameWith('hills', 1, 3);
		api().buildBuilding(a.x, a.y, 'deepmine');
		const back = decodeSave(encodeSave(pickPersisted(api())));
		assert.ok(back.ok, back.ok ? '' : back.reason);
		if (!back.ok) return;
		assert.equal(tileAt(back.state.tiles, a.x, a.y).building, 'deepmine');
		assert.equal(summarize(back.state).derived.buildings?.deepmine, 1);
		assert.ok(summarize(back.state).rates.ironOre > 0, 'the server derives the T3 income from the saved map');
		// an old save without the T3 keys loads with them at 0
		const raw = { ...pickPersisted(api()) } as Record<string, unknown>;
		const resources = { ...(raw.resources as Record<string, number>) };
		for (const key of ['herbs', 'sap', 'ironOre', 'spores', 'frostshard', 'pearls', 'salt']) delete resources[key];
		const old = decodeSave(encodeSave({ ...pickPersisted(api()), resources } as never));
		assert.ok(old.ok);
		if (old.ok) assert.equal(old.state.resources.sap, 0);
	});
});

test('every building (Producers, Extractors and Idols) has lore for its window', async () => {
	const { BUILDINGS, BUILDING_LORE } = await import('../../src/catalog/buildings');
	for (const def of BUILDINGS) assert.ok((BUILDING_LORE[def.id] ?? '').length > 20, `${def.id} has lore`);
});

test('farm sprites: both cows (the bell cow too), pigs and sheep look right, chickens look left', async () => {
	const { facesRight } = await import('../../src/config/pixelIcons');
	assert.equal(facesRight('animal_pig'), true);
	assert.equal(facesRight('animal_cow_1'), true);
	assert.equal(facesRight('animal_sheep'), true);
	assert.equal(facesRight('animal_chicken_1'), false);
	assert.equal(facesRight('animal_cow_2'), true);
});

test('timer_jump: a completion is bound to its own building, an Idol floor is the Idol timer, a finished job still carried is forged', () => {
	withBuildings(() => {
		const [a, b] = gameWith('forest', 2, 5);
		api().buildBuilding(a.x, a.y, 'lumberyard');
		api().buildBuilding(b.x, b.y, 'saptapper');
		const T0 = 1_000_000;
		const base = summarize(pickPersisted(api()));
		const job = (building: string, remainingSec: number, x = a.x) => ({ x, y: a.y, toLevel: 2, remainingSec, building });
		const was = { ...base, derived: { ...base.derived, buildingUpgrades: [job('idol_forest', 0.5)] } };
		// the saptapper rises 1 -> 2 on the credit of an Idol's job: refused; on its own job: fine
		const raised = { ...base, derived: { ...base.derived, buildings: { lumberyard: 1, saptapper: 2 }, buildingUpgrades: [] } };
		assert.equal(verifyTransition({ summary: was, serverSavedAt: T0 }, raised, T0 + 5000).includes('timer_jump'), true);
		const own = { ...base, derived: { ...base.derived, buildingUpgrades: [job('saptapper', 0.5)] } };
		assert.equal(verifyTransition({ summary: own, serverSavedAt: T0 }, raised, T0 + 5000).includes('timer_jump'), false);
		// a new Idol upgrade of 600 s is under the Idol's 3600 s floor; a Producer's 600 s is honest
		const idolJob = { ...base, derived: { ...base.derived, buildingUpgrades: [job('idol_forest', 600)] } };
		assert.equal(verifyTransition({ summary: base, serverSavedAt: T0 }, idolJob, T0 + 1000).includes('timer_jump'), true);
		const plain = { ...base, derived: { ...base.derived, buildingUpgrades: [job('lumberyard', 600)] } };
		assert.equal(verifyTransition({ summary: base, serverSavedAt: T0 }, plain, T0 + 1000).includes('timer_jump'), false);
		// a job with no time left that a save still carries
		const carried = { ...base, derived: { ...base.derived, buildingUpgrades: [job('lumberyard', 0)] } };
		assert.equal(verifyTransition({ summary: base, serverSavedAt: T0 }, carried, T0 + 1000).includes('timer_jump'), true);
	});
});

test('Extra Builder (Ember shop): one level adds one builder (5 with all three Gem shop levels), and two parallel timers pass verify without the Gem shop one', () => {
	withBuildings(() => {
		const prestige = (level: number) => ({ ...api().prestige, upgrades: { extrabuilder: level } });
		assert.equal(builderCount({ prestige: prestige(1) }), 2);
		assert.equal(builderCount({ prestige: prestige(2) }), 2, 'the shop sells one level; a stored higher one is cut to it');
		assert.equal(builderCount({ prestige: prestige(1), gemBuilders: 1 }), 3, 'with a Gem shop builder level it adds one');
		assert.equal(builderCount({ prestige: prestige(5), gemBuilders: 9 }), 5, 'the most there is: 1 + 1 Ember + 3 Gem shop');

		const [a, b] = gameWith('forest', 2, 5);
		api().buildBuilding(a.x, a.y, 'lumberyard');
		api().buildBuilding(b.x, b.y, 'saptapper');
		const first = summarize(pickPersisted(api()));
		store.setState({ prestige: prestige(1) } as never);
		assert.equal(api().upgradeBuilding(a.x, a.y), true);
		assert.equal(api().upgradeBuilding(b.x, b.y), true, 'the Ember builder is the second one');
		const two = summarize(pickPersisted(api()));
		assert.equal(two.derived.builders, 2);
		const T0 = 1_000_000;
		assert.equal(verifyTransition({ summary: first, serverSavedAt: T0 }, two, T0 + 5000, undefined, {}, 0).includes('timer_jump'), false);
		// without the Ember level the same two timers are refused
		const none = { ...two, derived: { ...two.derived, builders: 1 } };
		assert.equal(verifyTransition({ summary: first, serverSavedAt: T0 }, none, T0 + 5000, undefined, {}, 0).includes('timer_jump'), true);
	});
});

test('building copies: 1 of each Producer and Extractor at the start, 2 / 3 with the Ember Building Slots, 4 with the Gem shop slot too; an Idol stays one', () => {
	withBuildings(() => {
		const copies = (ctx: Parameters<typeof limitOf>[1]) => limitOf('buildingCopies', ctx);
		assert.equal(copies({}), 1);
		const prestige = (level: number) => ({ ...api().prestige, upgrades: { buildslots: level } });
		assert.equal(copies({ prestige: prestige(1) }), 2);
		assert.equal(copies({ prestige: prestige(2) }), 3);
		assert.equal(copies({ prestige: prestige(2), gemCraft: gemCraftOf({ building_slot: 1 }) }), 4);
		assert.equal(copies({ prestige: prestige(9), gemCraft: gemCraftOf({ building_slot: 1 }) }), 4, 'never past the hard limit');
		assert.equal(copiesAllowed(buildingDef('lumberyard'), 4), 4);
		assert.equal(copiesAllowed(buildingDef('idol_forest'), 4), 1);

		const tiles = gameWith('forest', 3, 5);
		const [a, b, c] = tiles;
		assert.equal(api().buildBuilding(a.x, a.y, 'lumberyard'), true);
		const base = {
			tiles: api().tiles,
			monsters: api().monsters,
			castleLevel: 3,
			castleUpgrade: null,
			buildingUpgrades: [],
			ownedTiles: 20,
		};
		assert.match(buildProblem({ ...base, buildingCopies: 1 }, b.x, b.y, 'lumberyard') ?? '', /already built/);
		assert.equal(buildProblem({ ...base, buildingCopies: 2 }, b.x, b.y, 'lumberyard'), null, 'a second copy with a Building Slot');
		assert.equal(buildProblem({ ...base, buildingCopies: 2 }, c.x, c.y, 'saptapper'), null, 'other types are not affected');
	});
});

test('general buildings: stand on any land except the lake, each level of each copy adds 1 % of its effect through the Idol economy, with their own copy caps', () => {
	withBuildings(() => {
		for (const id of ['watchtower', 'marketplace', 'trainingyard', 'scriptorium', 'guildhall', 'garrison']) {
			const def = buildingDef(id)!;
			assert.equal(def.kind, 'general');
			assert.ok(fitsBiome(def, 'forest') && fitsBiome(def, 'swamp') && !fitsBiome(def, 'lake') && !fitsBiome(def, 'castle'), id);
			assert.ok([2, 3].includes(copiesAllowed(def, 1)), `${id} has its own cap`);
		}
		const [a, b] = gameWith('forest', 2, 5);
		assert.equal(api().buildBuilding(a.x, a.y, 'watchtower'), true);
		assert.equal(api().buildBuilding(b.x, b.y, 'watchtower'), true, 'a second Watchtower, no Building Slot needed');
		assert.equal(idolEconomy(api().tiles).damagePct, 2, 'two level-1 Watchtowers: 1 % each');
		store.setState({ tiles: patchTile(api().tiles, a.x, a.y, { buildingLevel: 4 }) });
		assert.equal(idolEconomy(api().tiles).damagePct, 5, 'level 4 + level 1');
	});
});

test('building_copies: a save with four copies of one Producer is flagged unless the ledger holds the Gem shop slot; three are fine', () => {
	withBuildings(() => {
		const [a, b, c, d] = gameWith('forest', 4, 5);
		for (const t of [a, b, c, d]) api().buildBuilding(t.x, t.y, 'lumberyard');
		const T0 = 1_000_000;
		const first = summarize(pickPersisted(api()));
		assert.equal(first.derived.maxCopies, Math.max(1, builtBuildings(api().tiles).length));
		const flags = (summary: typeof first, slots: number) => verifyTransition({ summary, serverSavedAt: T0 }, summary, T0 + 5000, undefined, {}, 0, slots);
		// a save that holds both Ember Building Slots levels (3 copies)
		const four = { ...first, derived: { ...first.derived, maxCopies: 4, emberCopies: 3 } };
		const three = { ...first, derived: { ...first.derived, maxCopies: 3, emberCopies: 3 } };
		assert.equal(flags(four, 0).includes('building_copies'), true);
		assert.equal(flags(four, 1).includes('building_copies'), false, 'the Gem shop slot allows the fourth');
		assert.equal(flags(three, 0).includes('building_copies'), false);
		// a row from before the field allows what the Ember shop gives at most
		const legacy = { ...first, derived: { ...first.derived, maxCopies: 3, emberCopies: undefined } };
		assert.equal(flags(legacy, 0).includes('building_copies'), false);
		assert.equal(flags({ ...legacy, derived: { ...legacy.derived, maxCopies: 4 } }, 0).includes('building_copies'), true);
	});
});

test('building_copies: the copies a save may hold follow its own Ember Building Slots levels (IDL-411)', () => {
	withBuildings(() => {
		gameWith('forest', 4, 5);
		const T0 = 1_000_000;
		const flagsFor = (level: number, copies: number, slots = 0) => {
			const prestige = { ...api().prestige, upgrades: { ...api().prestige.upgrades, buildslots: level } };
			const summary = summarize({ ...pickPersisted(api()), prestige });
			assert.equal(summary.derived.emberCopies, 1 + level, 'the summary records 1 + the level');
			const next = { ...summary, derived: { ...summary.derived, maxCopies: copies } };
			return verifyTransition({ summary: next, serverSavedAt: T0 }, next, T0 + 5000, undefined, {}, 0, slots).includes('building_copies');
		};
		assert.equal(flagsFor(0, 1), false);
		assert.equal(flagsFor(0, 2), true, 'a second copy needs a Building Slots level');
		assert.equal(flagsFor(1, 2), false);
		assert.equal(flagsFor(1, 3), true);
		assert.equal(flagsFor(2, 3), false);
		assert.equal(flagsFor(2, 4), true, 'the fourth needs the Gem shop slot');
		assert.equal(flagsFor(2, 4, 1), false);
		assert.equal(flagsFor(0, 2, 1), false, 'the Gem shop slot is the second copy of a save without Ember levels');
	});
});

test('building_copies: Building Slots levels cannot be claimed without the Embers that pay for them (IDL-411)', () => {
	withBuildings(() => {
		gameWith('forest', 4, 5);
		const check = (legacyEarned: number) => {
			const prestige = { rebirths: 1, legacyPoints: 0, legacyEarned, upgrades: { buildslots: 2 }, shopVersion: 2 };
			const unpacked = unpackBody(packBody({ ...pickPersisted(api()), prestige }) as never);
			assert.ok('raw' in unpacked);
			return sanitizeSave((unpacked as { raw: unknown }).raw);
		};
		// both levels cost 80 + 240 Embers; the Embers ever earned are the server's (settleEmbers, the server-run rebirth), so the levels are bounded by them
		const unpaid = check(100);
		assert.equal(unpaid.ok, false);
		if (!unpaid.ok) assert.match(unpaid.reason, /embers do not add up/);
		const paid = check(320);
		assert.ok(paid.ok, paid.ok ? '' : paid.reason);
		if (paid.ok) assert.equal(summarize(paid.state).derived.emberCopies, 3);
	});
});
