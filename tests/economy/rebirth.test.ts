import test from 'node:test';
import assert from 'node:assert/strict';
import { api, freshGame, growTo, owned, setResources, store, tileAt, rawSnapshot } from '../helpers';
import { CASTLE_UPGRADE, CASTLE_X, CASTLE_Y } from '../../src/config/castle';
import { CLICK_LADDER, INITIAL_RESOURCES, STARTING_GEMS } from '../../src/config/economy';
import { biomesOnLand } from '../../src/lib/discovery';
import { EMBER_RETIRED, EMBER_UPGRADES, REBIRTH, type EmberUpgradeId } from '../../src/config/rebirth';
import { emberLockedBy } from '../../src/utils/game/emberEffects';
import { calculateTileCost } from '../../src/utils/game/costs';
import { castleUpgradeDuration } from '../../src/utils/game/castle';
import { effectiveTileDiscount, tileDiscountCap, emberGain, rebirthStatus, emberSpent, emberUpgradeCost, emberIncomeBonus } from '../../src/utils/game/rebirth';
import { calculateLevel, totalStatPoints } from '../../src/utils/game/character';
import { INITIAL_CHARACTER_STATS } from '../../src/config/character';
import { sanitizeSave } from '../../src/lib/sanitizeSave';
import { patchTile } from '../../src/utils/world';
import { plainItem } from '../../src/lib/itemInstance';

const setCastleLevel = (level: number) =>
	store.setState((s) => {
		const tiles = patchTile(s.tiles, CASTLE_X, CASTLE_Y, { level });
		return { tiles };
	});

/** A run that has reached the rebirth line. */
const readyToRebirth = (castle = REBIRTH.minCastleLevel, tiles = REBIRTH.minTiles) => {
	freshGame();
	growTo(tiles);
	setCastleLevel(castle);
};

const snapshot = () => rawSnapshot();

test('rebirth needs the castle at the minimum level and no upgrade running', () => {
	freshGame();
	growTo(REBIRTH.minTiles);
	assert.equal(api().rebirth(), false);
	setCastleLevel(REBIRTH.minCastleLevel - 1);
	assert.equal(api().rebirth(), false);
	setCastleLevel(REBIRTH.minCastleLevel);
	store.setState({ castleUpgrade: { toLevel: REBIRTH.minCastleLevel + 1, remainingSec: 100 } });
	assert.equal(api().rebirth(), false);
	store.setState({ castleUpgrade: null });
	assert.equal(api().rebirth(), true);
});

test('rebirthStatus lists what is missing, and agrees with what rebirth() does', () => {
	freshGame();
	let status = rebirthStatus(api());
	assert.equal(status.canRebirth, false);
	assert.deepEqual(
		status.requirements.map((r) => [r.id, r.met]),
		[
			['castle', false],
			['tiles', false],
			['idle', true],
		],
	);
	assert.equal(status.requirements[0].needed, REBIRTH.minCastleLevel);
	assert.equal(status.requirements[1].needed, REBIRTH.minTiles);

	growTo(REBIRTH.minTiles);
	status = rebirthStatus(api());
	assert.deepEqual(
		status.requirements.map((r) => r.met),
		[false, true, true],
	);
	assert.equal(status.requirements[1].current, status.ownedTiles);

	setCastleLevel(REBIRTH.minCastleLevel);
	store.setState({ castleUpgrade: { toLevel: REBIRTH.minCastleLevel + 1, remainingSec: 100 } });
	status = rebirthStatus(api());
	assert.deepEqual(
		status.requirements.map((r) => r.met),
		[true, true, false],
	);
	assert.equal(status.canRebirth, false);

	store.setState({ castleUpgrade: null });
	status = rebirthStatus(api());
	assert.equal(status.canRebirth, true);
	assert.equal(status.gain, emberGain(REBIRTH.minCastleLevel, status.ownedTiles));
	assert.ok(status.gain >= 1);
	assert.equal(api().rebirth(), true);
});

test('rebirth grants points by the formula, resets the run and keeps the identity', () => {
	readyToRebirth(8, REBIRTH.minTiles + 5);
	const expected = emberGain(8, owned());
	assert.ok(expected >= 1);
	store.setState({ playerName: 'Hero', playerClass: 'mage', playSeconds: 12345 });
	setResources({ gold: 777 });
	const before = { xp: api().resources.xp, stats: { ...api().characterStats }, level: api().level.level };
	assert.equal(api().rebirth(), true);

	const s = api();
	assert.deepEqual(
		{ rebirths: s.prestige.rebirths, points: s.prestige.legacyPoints, earned: s.prestige.legacyEarned },
		{ rebirths: 1, points: expected, earned: expected },
	);
	assert.equal(owned(), 5, 'a rebirth starts with the castle and its 4 free neighbours');
	assert.equal(s.freeTiles, 5);
	assert.equal(tileAt(s.tiles, CASTLE_X, CASTLE_Y).level, 1);
	assert.equal(s.clickLevel, 0);
	assert.deepEqual(s.farmLevels, {});
	// the character carries over: the XP, the level it gives, the attributes with the points still to spend
	assert.equal(s.resources.xp, before.xp);
	assert.equal(s.level.level, calculateLevel(before.xp).level);
	assert.ok(s.level.level > 1);
	assert.deepEqual(s.characterStats, {
		...before.stats,
		// the level's points, and the 20 a rebirth adds for good (IDL-100)
		availablePoints: before.stats.availablePoints + Math.max(0, totalStatPoints(s.level.level) - totalStatPoints(before.level)) + 20,
	});
	assert.equal(s.castleUpgrade, null);
	assert.equal(s.resources.gold, INITIAL_RESOURCES.gold);
	assert.equal(s.playerName, 'Hero');
	assert.equal(s.playerClass, 'mage');
	assert.equal(s.playSeconds, 12345);
	// every resource's modifier now includes the Embers income bonus
	const base = 1 + CASTLE_UPGRADE.baseResourceMultiplier + 0.025 * 10; // castle 1 + int/cha gold
	assert.ok(Math.abs(1 + s.resourceRates.modifiers.gold - base * (1 + emberIncomeBonus(expected))) < 1e-9);
	// and the game can be played on
	api().tick(1000);
	assert.ok(api().resources.gold > INITIAL_RESOURCES.gold);
});

test('gains grow with the castle level and the territory, and a tiny run earns nothing', () => {
	assert.ok(emberGain(10, 50) > emberGain(6, 50));
	assert.ok(emberGain(6, 80) > emberGain(6, 20));
	assert.equal(emberGain(5, 100), 0);
	freshGame();
	setCastleLevel(REBIRTH.minCastleLevel);
	assert.equal(api().rebirth(), false); // 1 tile
	growTo(REBIRTH.minTiles - 1);
	assert.equal(api().rebirth(), false); // still too little territory
	growTo(REBIRTH.minTiles);
	assert.equal(api().rebirth(), true);
});

test('the shop: cost curve, max level, not enough points, validated ids', () => {
	freshGame();
	assert.equal(api().buyEmberUpgrade('thrift'), false);
	store.setState((s) => ({ prestige: { ...s.prestige, rebirths: 1, legacyPoints: 100000, legacyEarned: 100000 } }));
	assert.equal(api().buyEmberUpgrade('nonsense' as EmberUpgradeId), false);
	for (const id of Object.keys(EMBER_UPGRADES) as EmberUpgradeId[]) {
		const before = api().prestige.legacyPoints;
		if (EMBER_RETIRED.has(id)) {
			assert.equal(api().buyEmberUpgrade(id), false, `${id} is retired and cannot be bought`);
			continue;
		}
		if (emberLockedBy(api().prestige, id)) {
			assert.equal(api().buyEmberUpgrade(id), false, `${id} waits for another upgrade`);
			continue;
		}
		assert.equal(api().buyEmberUpgrade(id), true);
		assert.equal(before - api().prestige.legacyPoints, emberUpgradeCost(id, 0));
	}
	for (let i = 0; i < 20; i++) api().buyEmberUpgrade('thrift');
	assert.equal(api().prestige.upgrades.thrift, EMBER_UPGRADES.thrift.maxLevel);
	// points are conserved
	assert.equal(api().prestige.legacyPoints + emberSpent(api().prestige.upgrades), api().prestige.legacyEarned);
	assert.ok(emberUpgradeCost('thrift', 5) > emberUpgradeCost('thrift', 0));
});

test('each rebirth needs more tiles, and tiles above the requirement pay extra Embers', () => {
	assert.equal(REBIRTH.tilesNeeded(0), REBIRTH.minTiles);
	assert.equal(REBIRTH.tilesNeeded(3), REBIRTH.minTiles + 3 * REBIRTH.tilesPerRebirth);
	const need = REBIRTH.tilesNeeded(2);
	assert.ok(REBIRTH.gain(8, need + 100, 2) > REBIRTH.gain(8, need, 2));
	freshGame();
	store.setState((s) => ({ prestige: { ...s.prestige, rebirths: 1, legacyPoints: 1, legacyEarned: 1 } }));
	setCastleLevel(REBIRTH.minCastleLevel);
	growTo(REBIRTH.minTiles);
	assert.equal(rebirthStatus(api()).canRebirth, false, 'the second rebirth needs more than the first');
	growTo(REBIRTH.tilesNeeded(1));
	assert.equal(rebirthStatus(api()).canRebirth, true);
});

test('shop effects: thrift, master builders, click mastery, provisions', () => {
	freshGame();
	store.setState((s) => ({ prestige: { ...s.prestige, rebirths: 1, legacyPoints: 500, legacyEarned: 500 } }));
	growTo(REBIRTH.tilesNeeded(1));
	const tileBefore = calculateTileCost(owned(), effectiveTileDiscount(api().characterStats, api().prestige)).gold;
	const durationBefore = castleUpgradeDuration(1, api().prestige);
	setResources({ gold: 0 });
	const clickBefore = api().clickForGold({ eventId: 1, now: 0, trusted: true });

	for (let i = 0; i < 3; i++) {
		api().buyEmberUpgrade('thrift');
		api().buyEmberUpgrade('builders');
		api().buyEmberUpgrade('mastery');
		api().buyEmberUpgrade('provisions');
	}
	const p = api().prestige;
	assert.ok(calculateTileCost(owned(), effectiveTileDiscount(api().characterStats, p)).gold < tileBefore);
	assert.ok(castleUpgradeDuration(1, p) < durationBefore);
	assert.ok(Math.abs(castleUpgradeDuration(1, p) - Math.floor(durationBefore * (1 - 3 * EMBER_UPGRADES.builders.effectPerLevel))) <= 1);
	setResources({ gold: 0 });
	const clickAfter = api().clickForGold({ eventId: 2, now: 10_000, trusted: true });
	assert.ok(Math.abs(clickAfter / clickBefore - (1 + 3 * EMBER_UPGRADES.mastery.effectPerLevel)) < 0.05);
	assert.ok(CLICK_LADDER[0].power > 0);

	// provisions arrive with the next run
	setCastleLevel(REBIRTH.minCastleLevel);
	assert.equal(api().rebirth(), true);
	assert.equal(api().resources.gold, INITIAL_RESOURCES.gold + 3 * EMBER_UPGRADES.provisions.bundle.gold!);
	assert.equal(api().resources.wood, 3 * EMBER_UPGRADES.provisions.bundle.wood!);
});

test('thrift together with charisma can never discount more than the cap', () => {
	freshGame();
	store.setState((s) => ({
		characterStats: { ...s.characterStats, tileCostDiscount: 25 },
		prestige: { rebirths: 1, legacyPoints: 0, legacyEarned: 100, upgrades: { thrift: 10 } },
	}));
	assert.equal(effectiveTileDiscount(api().characterStats, api().prestige), REBIRTH.discountCapPercent);
});

test('a full reset (not a rebirth) wipes the Embers too', () => {
	readyToRebirth(7, REBIRTH.minTiles + 5);
	assert.equal(api().rebirth(), true);
	assert.ok(api().prestige.legacyEarned > 0);
	api().resetGame();
	assert.deepEqual(api().prestige, { rebirths: 0, legacyPoints: 0, legacyEarned: 0, upgrades: {}, shopVersion: 2 });
});

test('saves: prestige survives validation, forged Embers is rejected', () => {
	readyToRebirth(7, REBIRTH.minTiles + 10);
	assert.equal(api().rebirth(), true);
	api().buyEmberUpgrade('builders');
	api().buyEmberUpgrade('thrift');
	assert.equal(sanitizeSave(snapshot()).ok, true);

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const rejects = (mutate: (raw: any) => void, label: string) => {
		const raw = snapshot();
		mutate(raw);
		assert.equal(sanitizeSave(raw).ok, false, `${label} should be rejected`);
	};
	// the unspent balance is recomputed as earned minus spent, so a claimed balance cannot add anything; only a shop dearer than everything earned is refused
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const repaired = (mutate: (raw: any) => void, label: string) => {
		const raw = snapshot();
		const earned = raw.prestige.legacyEarned;
		mutate(raw);
		const result = sanitizeSave(raw);
		assert.equal(result.ok, true, `${label} should be repaired, not refused`);
		if (result.ok) assert.equal(result.state.prestige.legacyPoints + emberSpent(result.state.prestige.upgrades), result.state.prestige.legacyEarned, label);
		return { result, earned };
	};
	repaired((r) => (r.prestige.legacyPoints += 1), 'free points');
	// a claimed `legacyEarned` was never what sanitizeSave bounded (raising both numbers kept the sum): the server's Ember model clamps it (`settleEmbers`, flag `ember_jump`, tests/server/serverRebirth.test.ts)
	repaired((r) => (r.prestige.legacyEarned += 5), 'inflated earned points');
	repaired(
		(r) => (r.prestige.upgrades.mastery = 4),
		'shop level paid from the unspent balance (what a purchase does); one dearer than all Embers earned is refused below',
	);
	rejects((r) => (r.prestige.upgrades.mastery = 99999), 'shop level dearer than everything ever earned');
	rejects((r) => (r.prestige.upgrades.thrift = 99), 'level above the maximum: cut to it, then the shop costs more than everything earned');
	repaired((r) => (r.prestige.upgrades.hax = 1), 'unknown upgrade');
	rejects((r) => (r.prestige.rebirths = 0), 'points without a rebirth');
	rejects((r) => (r.prestige.rebirths = 999), 'more rebirths than points');
	rejects((r) => (r.prestige.legacyPoints = -1), 'negative points');
	rejects((r) => (r.prestige.legacyPoints = 1.5), 'fractional points');
	rejects((r) => (r.prestige = 'lots'), 'not an object');

	// a save from before Embers existed is still fine
	const old = snapshot();
	delete old.prestige;
	old.tiles = freshGame() && rawSnapshot().tiles;
	const reloaded = sanitizeSave({ ...rawSnapshot(), prestige: undefined });
	assert.equal(reloaded.ok, true);
	if (reloaded.ok) assert.equal(reloaded.state.prestige.legacyEarned, 0);
});

// ---- Gems: the premium currency --------------------------------------------------------------------------------

test('Gems: a new game starts with the starting purse, a rebirth keeps the balance, Embers stays separate', () => {
	readyToRebirth();
	assert.equal(api().gems, STARTING_GEMS);
	store.setState({ gems: 1234 });
	setResources({ gold: 0 });
	assert.equal(api().rebirth(), true);
	assert.equal(api().gems, 1234, 'gems are not wiped by a rebirth');
	assert.ok(api().prestige.legacyPoints > 0, 'the rebirth currency is Embers, a different balance');
});

test('Gems in saves: a save without them gets the starting purse, a saved balance is kept, junk is refused', () => {
	freshGame();
	const raw = snapshot() as Record<string, unknown>;
	delete raw.gems;
	const old = sanitizeSave(raw);
	assert.ok(old.ok && old.state.gems === STARTING_GEMS);
	const kept = sanitizeSave({ ...raw, gems: 42 });
	assert.ok(kept.ok && kept.state.gems === 42);
	for (const bad of [-1, 1.5, NaN, '1000', 1e12]) assert.equal(sanitizeSave({ ...raw, gems: bad }).ok, false, `gems ${String(bad)}`);
});

test('the Ember income bonus flattens: the first rebirth is worth far less than the old +6 % per Ember, and more Embers always help', () => {
	assert.equal(emberIncomeBonus(0), 0);
	const first = emberIncomeBonus(22);
	assert.ok(first > 0.6 && first < 0.95, `a first rebirth gives about +77 %, got ${first}`);
	let last = 0;
	for (const earned of [1, 5, 22, 47, 76, 170, 500, 5000]) {
		const bonus = emberIncomeBonus(earned);
		assert.ok(bonus > last, 'more Embers earned never pay less');
		last = bonus;
	}
	assert.ok(emberIncomeBonus(170) < (0.06 * 170) / 3, 'far below the old linear bonus late');
	assert.ok(
		emberIncomeBonus(170) - emberIncomeBonus(147) < emberIncomeBonus(22) - emberIncomeBonus(0),
		'a late stretch of 23 Embers adds less than the first 22',
	);
});

test('the browser puts the pieces the server kept into the new bag, and nothing else survives', () => {
	readyToRebirth(7, REBIRTH.minTiles + 10);
	const kept = { ...plainItem('emberbrand'), rarity: 'legendary' };
	assert.equal(api().rebirth(undefined, [kept]), true);
	const gear = api().bag.filter((slot) => slot && 'item' in slot);
	assert.deepEqual(gear, [{ item: kept }]);
});

test('Treasury Charter raises the tile-discount cap 3 points a level to 75 at level 10, and nothing can take it past 80', () => {
	const at = (charter: number) => tileDiscountCap({ rebirths: 1, legacyPoints: 0, legacyEarned: 100, upgrades: { charter } });
	assert.equal(at(0), 45);
	assert.equal(at(1), 48);
	assert.equal(at(10), 75);
	assert.ok(at(10) <= REBIRTH.discountMaxPercent);
	assert.equal(tileDiscountCap(undefined), 45);
	// the sources add up to 76 at most (Charisma 25 + Thrift 20 + Bulk 8 + Warrior 3 + gear 10 + Paragon 10): here without the gear's 10, so 66, under the Charter cap of 75
	freshGame();
	store.setState((s) => ({
		characterStats: { ...s.characterStats, tileCostDiscount: 25 },
		prestige: { rebirths: 1, legacyPoints: 0, legacyEarned: 100, upgrades: { thrift: 10, charter: 10 } },
	}));
	assert.equal(effectiveTileDiscount(api().characterStats, api().prestige, { bulk: 8 }, 'warrior', undefined, 10), 66);
});

test("a rebirth hands the attribute points back by default; with the player's choice to keep them they stay and only the extra points are free", () => {
	for (const keepAttrs of [false, true]) {
		readyToRebirth();
		store.setState((s) => ({ characterStats: { ...s.characterStats, availablePoints: 30 } }));
		for (let i = 0; i < 5; i++) assert.ok(api().addStatPoint('strength'));
		const level = calculateLevel(api().resources.xp).level;
		const spent = 5;
		assert.equal(api().rebirth(undefined, [], { keepAttrs }), true);
		const after = api().characterStats;
		const budget = totalStatPoints(level) + 20; // the level's points plus the rebirth's 20
		if (keepAttrs) {
			assert.equal(after.strength, INITIAL_CHARACTER_STATS.strength + spent, 'the allocation stays');
			assert.equal(after.availablePoints, budget - spent, 'only the points above it are free');
		} else {
			assert.equal(after.strength, INITIAL_CHARACTER_STATS.strength, 'every point went back');
			assert.equal(after.availablePoints, budget);
		}
	}
});

test("a rebirth keeps the paragon points unless the server's answer took them back", () => {
	readyToRebirth();
	store.setState({ paragonSpent: { damage: 4 } } as never);
	assert.equal(api().rebirth(), true);
	assert.deepEqual(api().paragonSpent, { damage: 4 });
	readyToRebirth();
	store.setState({ paragonSpent: { damage: 4 } } as never);
	assert.equal(api().rebirth(undefined, [], { paragon: { ver: 3, spent: {}, freeUsed: false } }), true);
	assert.deepEqual(api().paragonSpent, {});
});

test('a rebirth keeps the biomes the account has met while the map starts again (IDL-87)', () => {
	readyToRebirth(8, REBIRTH.minTiles + 5);
	const met = biomesOnLand(api().tiles);
	assert.ok(met.length > 0);
	store.setState({ discovered: [] }); // a save from before the list: the rebirth adds what the land holds before it is wiped
	assert.equal(api().rebirth(), true);
	assert.deepEqual(api().discovered, met);
	assert.equal(owned(), 5, 'the map did start again');
});
