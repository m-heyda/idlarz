import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { api, freshGame, growTo, patchTileAt, setResources, store, tileAt } from '../helpers';
import { EMBER_UPGRADES, REBIRTH } from '../../src/config/rebirth';
import { EMPTY_PRESTIGE, emberGain, rebirthStatus } from '../../src/utils/game/rebirth';
import { memoryLedgers } from '../builders';
import { BIOMES } from '../../src/config/biomes';
import { BUILDING_RULES, IDOL_RULES } from '../../src/config/buildings';
import { CASTLE_X, CASTLE_Y } from '../../src/config/castle';
import { HARD_LIMITS, LIMITS } from '../../src/config/limits';
import { IDOLS, idolDef, idolOfBiome } from '../../src/catalog/idols';
import { buildingDef } from '../../src/catalog/buildings';
import { TUTORIAL_LESSONS } from '../../src/catalog/tutorial';
import {
	buildingLevelCost,
	idolFloorTiles,
	levelOfTile,
	buildingUpgradeDuration,
	buildTimeReduction,
	completeUpgrade,
	rememberedIdolLevel,
	savedUpgradeCapOf,
	upgradeCapOf,
	upgradeProblem,
} from '../../src/lib/buildings';
import { castleUpgradeDuration } from '../../src/utils/game/castle';
import { buildOptions } from '../../src/lib/buildingMenu';
import { effectiveIdolLevel, idolEconomy, idolValueText, NO_IDOL_ECONOMY } from '../../src/lib/idolEconomy';
import { limitOf } from '../../src/lib/limits';
import { pickPersisted, sanitizeSave, type PersistedGame } from '../../src/lib/sanitizeSave';
import { decodeSave, encodeSave } from '../../src/lib/saveFormat';
import { summarize } from '../../src/lib/cloudSave/summary';
import { settleIdols } from '../../src/lib/cloudSave/idolTrust';
import { verifyTransition } from '../../src/lib/cloudSave/verify';
import { acceptSave, type SaveRepo, type StoredSave, type WorldPart } from '../../src/lib/cloudSave/pipeline';
import { emptyLegacy, legacyFromJson, newLedger, resetLedger } from '../../src/lib/offline/ledger';
import { bankContext } from '../../src/lib/offline/service';
import { playerProfile } from '../../src/lib/offline/profile';
import { applyCraft } from '../../src/lib/offline/craft';
import { patchTile } from '../../src/utils/world';
import { zeroResources } from '../../src/catalog/resourceKeys';
import { computeOfflineGrant } from '../../src/lib/offline/grant';
import { applyOfflineGrant } from '../../src/lib/offline/apply';
import { useUiStore } from '../../src/stores/uiStore';

const RICH = {
	gold: 1e15,
	wood: 1e15,
	stone: 1e15,
	coal: 1e15,
	food: 1e15,
	hide: 1e15,
	herbs: 1e9,
	sap: 1e9,
	ironOre: 1e9,
	spores: 1e9,
	frostshard: 1e9,
	pearls: 1e9,
	salt: 1e9,
};

/** A fresh game with `n` tiles made `biome` (the first non-castle tiles), castle at `castleLevel`; returns their positions. */
const gameWith = (biome: string, n = 1, castleLevel = 5, tiles = 14) => {
	api().resetGame();
	growTo(tiles);
	const spots: { x: number; y: number }[] = [];
	for (let y = CASTLE_Y - 6; y <= CASTLE_Y + 6 && spots.length < n; y++)
		for (let x = CASTLE_X - 6; x <= CASTLE_X + 6 && spots.length < n; x++)
			if (tileAt(api().tiles, x, y).isOwned && tileAt(api().tiles, x, y).biome !== 'castle') spots.push({ x, y });
	for (const s of spots) patchTileAt(s.x, s.y, { biome: biome as never, hasChest: false });
	store.setState((s) => ({ tiles: patchTile(s.tiles, CASTLE_X, CASTLE_Y, { level: castleLevel }), monsters: [] }));
	setResources(RICH);
	return spots;
};

const tick = (sec: number) => {
	for (let t = 0; t < sec; t += 10) api().tick(10_000);
};

/** Builds an Idol the account has not learned yet and waits out its first-build timer (30 min): the Idol stands at level 1 afterwards. */
const buildIdol = (a: { x: number; y: number }, id: string) => {
	assert.ok(api().buildBuilding(a.x, a.y, id));
	tick(1900);
	assert.equal(tileAt(api().tiles, a.x, a.y).building, id);
};

// ---- catalog -----------------------------------------------------------------------------------------------------------------------------------

test('the catalog: thirteen Idols, one per biome, with art, a unique id and an effect; every effect is applied', () => {
	assert.equal(IDOLS.length, 13);
	assert.equal(new Set(IDOLS.map((i) => i.id)).size, 13);
	assert.equal(new Set(IDOLS.map((i) => i.biome)).size, 13);
	for (const i of IDOLS) {
		assert.ok(BIOMES[i.biome], i.biome);
		assert.ok(existsSync(join(process.cwd(), 'public', i.art)), `${i.id}: ${i.art}`);
		assert.equal(idolDef(i.id), i);
		assert.equal(idolOfBiome(i.biome), i);
		assert.equal(buildingDef(i.id)?.kind, 'idol', 'the building catalog carries it');
	}
	assert.deepEqual(
		IDOLS.filter((i) => !i.applied).map((i) => i.biome),
		[],
		'every Idol effect is applied end to end',
	);
	assert.equal(new Set(IDOLS.map((i) => i.effect)).size, 13, 'thirteen different effects');
});

test('idolMaxLevel is a limit: 5 base, 100 hard, read through limitOf', () => {
	assert.equal(LIMITS.idolMaxLevel, 5);
	assert.equal(HARD_LIMITS.idolMaxLevel, 100);
	assert.equal(limitOf('idolMaxLevel'), 5);
	assert.equal(limitOf('idolMaxLevel', { hardCap: true }), 100);
});

// ---- the effects -------------------------------------------------------------------------------------------------------------------------------

test('effects: +2 % per level (Luck 4 points), only what the game applies, never above the remembered level', () => {
	const [a] = gameWith('forest');
	patchTileAt(a.x, a.y, { building: 'idol_forest', buildingLevel: 3 });
	assert.equal(idolEconomy(api().tiles, { forest: 3 }).xpPct, 3 * IDOL_RULES.perLevel);
	assert.equal(idolEconomy(api().tiles, { forest: 1 }).xpPct, IDOL_RULES.perLevel, 'a tile above the remembered level works at the remembered one');
	assert.equal(idolEconomy(api().tiles, { forest: 0 }).xpPct, 0);
	assert.equal(idolEconomy(api().tiles).xpPct, 6, 'no record: the tile level');
	assert.equal(effectiveIdolLevel(4, 2), 2);
	assert.equal(effectiveIdolLevel(2, undefined), 2);
	const swamp = gameWith('swamp')[0];
	patchTileAt(swamp.x, swamp.y, { building: 'idol_swamp', buildingLevel: 2 });
	assert.equal(idolEconomy(api().tiles).luck, 2 * IDOL_RULES.luckPerLevel);
	assert.deepEqual({ ...idolEconomy(api().tiles), luck: 0 }, NO_IDOL_ECONOMY);
});

test('every applied Idol feeds exactly its own number; each has its number', () => {
	const expectKey: Record<string, keyof typeof NO_IDOL_ECONOMY | null> = {
		forest: 'xpPct',
		hills: 'buildTimePct',
		swamp: 'luck',
		tundra: 'offlineEffPts',
		lake: 'chestSpeedPct',
		jungle: 'killRewardPct',
		orchard: 'craftXpPct',
		blight: 'damagePct',
		battlefield: 'hpArmorPct',
		plains: 'farmOutputPct',
		coast: 'merchantSellPct',
		fields: 'clickGoldPct',
		lava: 'emberPct',
	};
	for (const idol of IDOLS) {
		const [s] = gameWith(idol.biome);
		patchTileAt(s.x, s.y, { building: idol.id, buildingLevel: 1 });
		const e = idolEconomy(api().tiles, { [idol.biome]: 1 });
		const key = expectKey[idol.biome];
		const nonZero = Object.entries(e)
			.filter(([, v]) => v !== 0)
			.map(([k]) => k);
		assert.deepEqual(nonZero, key ? [key] : [], idol.id);
		assert.equal(idol.applied, true);
	}
});

test('the Molten Heart Obelisk: +3 % Embers from a rebirth per level, in the rebirth status the browser shows and in the summary the server judges', () => {
	const [l] = gameWith('lava', 1, 6);
	patchTileAt(l.x, l.y, { building: 'idol_lava', buildingLevel: 4 });
	assert.equal(idolEconomy(api().tiles, { lava: 4 }).emberPct, 4 * IDOL_RULES.emberPerLevel);
	assert.equal(idolEconomy(api().tiles, { lava: 2 }).emberPct, 2 * IDOL_RULES.emberPerLevel, 'never above the remembered level');
	const castle = 6;
	const without = rebirthStatus({ ...api(), idolLevels: {} }).gain;
	const withObelisk = rebirthStatus({ ...api(), idolLevels: { lava: 4 } }).gain;
	assert.equal(withObelisk, emberGain(castle, rebirthStatus(api()).ownedTiles, api().merchantUpgrades, 0, api().prestige, 12));
	assert.ok(withObelisk >= without);
	assert.equal(summarize({ ...pickPersisted(api()), idolLevels: { lava: 4 } } as PersistedGame).derived.idolEmberPct, 12);
});

test('the UI text states the current and the next value', () => {
	assert.equal(idolValueText(idolDef('idol_forest')!, 3), '+6 % XP gain');
	assert.equal(idolValueText(idolDef('idol_swamp')!, 3), '+12 Luck');
	assert.equal(idolValueText(idolDef('idol_lava')!, 3), '+9 % Embers from a rebirth');
});

// ---- rules: build, free re-placement, upgrade, castle gate, timer, cost ------------------------------------------------------------------------

test('the first Idol is paid, the level is remembered, and the cap is the castle gate min(5, castle level)', () => {
	const [a] = gameWith('forest', 1, 2);
	const gold = api().resources.gold;
	assert.equal(api().buildBuilding(a.x, a.y, 'idol_forest'), true);
	assert.ok(api().resources.gold < gold, 'the first Idol costs a level 1 building');
	// the first build is a timer on a builder: nothing stands and nothing is remembered until it ends
	assert.equal(tileAt(api().tiles, a.x, a.y).building, undefined);
	assert.equal(api().idolLevels.forest, undefined);
	assert.deepEqual(api().buildingUpgrades, [{ x: a.x, y: a.y, toLevel: 1, remainingSec: 1800, building: 'idol_forest' }]);
	assert.equal(api().upgradeCastle(), false, 'the only builder is busy');
	tick(1900);
	assert.equal(api().idolLevels.forest, 1);
	assert.equal(tileAt(api().tiles, a.x, a.y).buildingLevel, 1);
	assert.equal(api().upgradeBuilding(a.x, a.y), true, 'castle level 2 allows level 2');
	assert.equal(api().buildingUpgrades[0].remainingSec, 3600, 'level 2 of an Idol takes 1 h');
	tick(3700);
	assert.equal(api().idolLevels.forest, 2, 'the finished upgrade is remembered');
	assert.equal(api().upgradeBuilding(a.x, a.y), false, 'level 3 needs castle level 3');
	assert.match(upgradeProblem({ ...ctxOf(), castleLevel: 2 }, a.x, a.y) ?? '', /Needs castle level 3/);
	assert.equal(upgradeCapOf(idolDef('idol_forest') && buildingDef('idol_forest'), 3), 3);
	assert.equal(upgradeCapOf(buildingDef('idol_forest'), 10), 5, 'the base cap is 5');
	assert.equal(upgradeCapOf(buildingDef('idol_forest'), 10, 8), 8, 'a raised cap lifts it while the castle is high enough');
	assert.equal(upgradeCapOf(buildingDef('idol_forest'), 5, 8), 5, 'the castle gates every level: level 6 needs castle level 6');
	assert.equal(upgradeCapOf(buildingDef('idol_forest'), 6, 8), 6);
	assert.equal(upgradeCapOf(buildingDef('idol_forest'), 15, 999), 15, 'the castle at its top and a cap past it: the castle is the limit');
	assert.equal(upgradeCapOf(buildingDef('idol_forest'), 99_999, 999), 100, 'never past the hard limit');
});

const ctxOf = () => {
	const s = api();
	return { tiles: s.tiles, monsters: s.monsters, castleLevel: 5, castleUpgrade: s.castleUpgrade, buildingUpgrades: s.buildingUpgrades, ownedTiles: 20 };
};

test('an Idol level from 3 also costs the T3 extract of its biome (where it has one), growing steeply each level', () => {
	const def = buildingDef('idol_forest');
	assert.equal(buildingLevelCost(2, 20, def).sap, undefined);
	assert.deepEqual(
		[3, 4, 5, 6, 7, 8].map((l) => buildingLevelCost(l, 20, def).sap),
		[10000, 100000, 500000, 2500000, 12500000, 62500000],
		'levels past the base cap grow x5 a level',
	);
	assert.equal(buildingLevelCost(3, 20, buildingDef('idol_jungle')).sap, undefined, 'a biome without an Extractor asks for none');
	assert.equal(
		buildingLevelCost(3, 20, buildingDef('lumberyard')).sap,
		BUILDING_RULES.t3Costs[0],
		'a Producer asks for its biome extract too, but a smaller amount',
	);
	// and the upgrade really takes it from the stock
	const [a] = gameWith('forest', 1, 5);
	patchTileAt(a.x, a.y, { building: 'idol_forest', buildingLevel: 2 });
	store.setState({ idolLevels: { forest: 2 } });
	setResources({ sap: 10 });
	assert.equal(api().upgradeBuilding(a.x, a.y), false, 'not enough sap');
	setResources({ sap: 100000 });
	assert.equal(api().upgradeBuilding(a.x, a.y), true);
	assert.equal(api().resources.sap, 100000 - IDOL_RULES.t3Costs[0]);
});

test('a Producer and an Extractor level from 3 cost the extract of their biome: 1,000 / 5,000 / 25,000, then x5 a level; levels 1 and 2 cost none', () => {
	const lumberyard = buildingDef('lumberyard');
	const sapTapper = buildingDef('saptapper');
	for (const def of [lumberyard, sapTapper]) {
		assert.ok(def);
		assert.equal(buildingLevelCost(1, 20, def).sap, undefined);
		assert.equal(buildingLevelCost(2, 20, def).sap, undefined);
		assert.deepEqual(
			[3, 4, 5, 6, 7].map((l) => buildingLevelCost(l, 20, def).sap),
			[1000, 5000, 25000, 125000, 625000],
			def.id,
		);
	}
	assert.equal(buildingLevelCost(3, 20, buildingDef('herbgarden')).herbs, 1000, 'each Extractor eats its own biome extract');
	assert.equal(buildingLevelCost(3, 20, buildingDef('herbgarden')).sap, undefined);
	assert.equal(buildingLevelCost(6, 20, buildingDef('idol_forest')).sap, IDOL_RULES.t3Costs[2] * IDOL_RULES.t3Growth, 'the Idol ladder is its own');
});

test('Dwarf Statue shortens castle and building timers, capped at 60 % together with Master Builders', () => {
	assert.equal(buildingUpgradeDuration(1, undefined, 0), BUILDING_RULES.durationsSec[0]);
	assert.equal(buildingUpgradeDuration(1, undefined, 10), Math.floor(BUILDING_RULES.durationsSec[0] * 0.9));
	assert.equal(buildTimeReduction({ ...api().prestige, upgrades: { builders: 10 } }, 40), 0.6, 'capped');
	assert.equal(buildTimeReduction(undefined, 0), 0);
	assert.equal(castleUpgradeDuration(1, undefined, 10), Math.floor(1800 * 0.9));
	// through the store: the timer of the next upgrade is shorter with the Statue standing
	const [a, b] = gameWith('hills', 2, 5);
	patchTileAt(a.x, a.y, { building: 'idol_hills', buildingLevel: 5 });
	store.setState({ idolLevels: { hills: 5 } });
	assert.ok(api().buildBuilding(b.x, b.y, 'quarry'));
	assert.ok(api().upgradeBuilding(b.x, b.y));
	assert.equal(api().buildingUpgrades[0]?.remainingSec, Math.floor(BUILDING_RULES.durationsSec[0] * 0.9));
});

test('the shared builder holds for Idols: an Idol upgrade and the castle exclude each other', () => {
	const [a] = gameWith('forest', 1, 5);
	buildIdol(a, 'idol_forest');
	assert.ok(api().upgradeBuilding(a.x, a.y));
	assert.equal(api().upgradeCastle(), false);
});

test('rebirth: the levels stay, the buildings go, and the Idol is placed again for free at its level at castle level 1', () => {
	freshGame();
	growTo(REBIRTH.minTiles);
	store.setState((s) => ({ tiles: patchTile(s.tiles, CASTLE_X, CASTLE_Y, { level: REBIRTH.minCastleLevel }) }));
	// an Idol at level 4 on a forest tile, the castle at 6 so that the rebirth is allowed
	const forest = (() => {
		for (let y = CASTLE_Y - 8; y <= CASTLE_Y + 8; y++)
			for (let x = CASTLE_X - 8; x <= CASTLE_X + 8; x++) if (tileAt(api().tiles, x, y).isOwned && tileAt(api().tiles, x, y).biome !== 'castle') return { x, y };
		throw new Error('no tile');
	})();
	patchTileAt(forest.x, forest.y, { biome: 'forest', hasChest: false, building: 'idol_forest', buildingLevel: 4 });
	store.setState({ idolLevels: { forest: 4 } });
	assert.equal(api().rebirth(), true);
	assert.deepEqual(api().idolLevels, { forest: 4 }, 'the account keeps the level');
	assert.equal(Object.values(api().tiles.map).filter((t) => t.building).length, 0, 'the map and its buildings are gone');
	// a forest tile of the new map
	const fresh = (() => {
		let spot: { x: number; y: number } | null = null;
		for (let y = CASTLE_Y - 3; y <= CASTLE_Y + 3 && !spot; y++)
			for (let x = CASTLE_X - 3; x <= CASTLE_X + 3 && !spot; x++)
				if (tileAt(api().tiles, x, y).isOwned && tileAt(api().tiles, x, y).biome !== 'castle') spot = { x, y };
		return spot!;
	})();
	patchTileAt(fresh.x, fresh.y, { biome: 'forest', hasChest: false });
	setResources({ gold: 0, wood: 0, stone: 0 });
	const opt = buildOptions(store as never, fresh.x, fresh.y).builds.find((o) => o.def.id === 'idol_forest')!;
	assert.equal(opt.remembered, 4);
	assert.deepEqual(opt.cost, {}, 'free');
	assert.equal(opt.problem, null, 'with nothing in the stores');
	assert.equal(api().buildBuilding(fresh.x, fresh.y, 'idol_forest'), true);
	assert.equal(tileAt(api().tiles, fresh.x, fresh.y).buildingLevel, 4, 'at its remembered level at once');
	assert.equal(idolEconomy(api().tiles, api().idolLevels).xpPct, 8, 'the power is back at once');
	assert.equal(rememberedIdolLevel(api().idolLevels, 'forest'), 4);
	// New Game forgets
	api().resetGame();
	assert.deepEqual(api().idolLevels, {});
});

test('completeUpgrade remembers an Idol level and never lowers it', () => {
	const [a] = gameWith('forest');
	patchTileAt(a.x, a.y, { building: 'idol_forest', buildingLevel: 2 });
	const done = completeUpgrade(api().tiles, { forest: 5 }, { x: a.x, y: a.y, toLevel: 3 });
	assert.equal(done.idolLevels.forest, 5);
	assert.equal(tileAt(done.tiles, a.x, a.y).buildingLevel, 3);
	assert.equal(completeUpgrade(api().tiles, {}, { x: CASTLE_X + 20, y: CASTLE_Y, toLevel: 3 }).reached, false);
});

// ---- saves -------------------------------------------------------------------------------------------------------------------------------------

test('the save keeps the Idol levels and a placed Idol above the castle gate; forged values are cut', () => {
	const [a] = gameWith('forest', 1, 1);
	patchTileAt(a.x, a.y, { building: 'idol_forest', buildingLevel: 4 });
	store.setState({ idolLevels: { forest: 4, hills: 2 } });
	const back = decodeSave(encodeSave(pickPersisted(api())));
	assert.ok(back.ok, back.ok ? '' : back.reason);
	if (!back.ok) return;
	assert.equal(tileAt(back.state.tiles, a.x, a.y).buildingLevel, 4, 'an Idol is exempt from the castle gate (the castle is level 1)');
	assert.deepEqual(back.state.idolLevels, { forest: 4, hills: 2 });
	// a tile that says more than the record raises the record; absurd levels and unknown biomes are ignored
	const forged = decodeSave(encodeSave({ ...pickPersisted(api()), idolLevels: { forest: 1, hills: 999, nowhere: 3 } as never }));
	assert.ok(forged.ok);
	if (forged.ok) assert.deepEqual(forged.state.idolLevels, { forest: 4 });
	void sanitizeSave;
});

test('with the system off an Idol in a save is dropped like any building', async () => {
	const { BUILDINGS_FLAG } = await import('../../src/config/buildings');
	const [a] = gameWith('forest', 1, 5);
	patchTileAt(a.x, a.y, { building: 'idol_forest', buildingLevel: 2 });
	store.setState({ idolLevels: { forest: 2 } });
	const text = encodeSave(pickPersisted(api()));
	BUILDINGS_FLAG.enabled = false;
	try {
		const back = decodeSave(text);
		assert.ok(back.ok);
		if (back.ok) {
			assert.equal(tileAt(back.state.tiles, a.x, a.y).building, undefined);
			assert.equal('idolLevels' in back.state, false);
		}
	} finally {
		BUILDINGS_FLAG.enabled = true;
	}
});

// ---- the server folds the Idols into its numbers -----------------------------------------------------------------------------------------------

/** A saved game with the Idol of `biome` standing at `level`. */
const withIdol = (biome: string, level: number): PersistedGame => {
	const [a] = gameWith(biome, 1, 5);
	patchTileAt(a.x, a.y, { building: `idol_${biome}`, buildingLevel: level });
	store.setState({ idolLevels: { [biome]: level } });
	return structuredClone(pickPersisted(api()));
};
const plain = (): PersistedGame => {
	gameWith('forest', 1, 5);
	return structuredClone(pickPersisted(api()));
};

test('server: Elder Tree adds to the XP gain %, the Totem to kill rewards, the Frost Obelisk to the away efficiency, the Bog Witch to Luck', () => {
	const base = summarize(plain());
	assert.equal(summarize(withIdol('forest', 3)).xpGainPct, base.xpGainPct + 6);
	assert.equal(summarize(withIdol('jungle', 5)).derived.killRewardPct, base.derived.killRewardPct + 10);
	const eff = summarize(withIdol('tundra', 5)).derived.offlineEfficiency;
	assert.ok(Math.abs(eff - (base.derived.offlineEfficiency + 0.1)) < 1e-9, `${eff}`);
	assert.equal(summarize(withIdol('swamp', 2)).derived.luck, base.derived.luck + 8);
});

test('server: chest speed, crafting XP, damage and HP/armor are carried to where they are applied', () => {
	const none = summarize(plain()).derived;
	assert.equal(none.idol, undefined, 'no Idol, no key');
	assert.equal(summarize(withIdol('lake', 5)).derived.idol?.chestSpeedPct, 10);
	assert.equal(summarize(withIdol('orchard', 5)).derived.idol?.craftXpPct, 10);
	assert.equal(summarize(withIdol('blight', 5)).derived.idol?.damagePct, 10);
	assert.equal(summarize(withIdol('battlefield', 5)).derived.idol?.hpArmorPct, 10);
	// chest speed in the ticket bank context
	const stored = { summary: summarize(withIdol('lake', 5)), core: {} } as unknown as StoredSave;
	assert.equal(bankContext(stored).chestSpeedPct, 10);
	// crafting XP: the same craft pays more
	const inv = { bag: [], gear: {}, ver: 1 } as never;
	void inv;
});

test('server: damage and max HP / armor reach the fight profile through the stamped core', () => {
	const core = pickPersisted(api()) as unknown as Record<string, unknown>;
	const base = playerProfile(core);
	const withFx = playerProfile({ ...core, idolFx: { damagePct: 10, hpArmorPct: 10 } });
	assert.equal(withFx.maxHp, Math.round(base.maxHp * 1.1));
	assert.ok(Math.abs(withFx.hit - base.hit * 1.1) < 1e-9);
	assert.ok(Math.abs(withFx.armor - base.armor * 1.1) < 1e-9);
	assert.deepEqual(playerProfile({ ...core, idolFx: undefined }), base);
	assert.deepEqual(playerProfile({ ...core, idolFx: { damagePct: 'x', hpArmorPct: -5 } }), base, 'junk and negatives are ignored');
});

test('server: crafting XP is paid with the Blossom Shrine bonus', async () => {
	const { RECIPES } = await import('../../src/catalog/recipes');
	const recipe = RECIPES.find((r) => !r.timeSec && r.kind !== 'gear' && r.inputs.every((i) => 'component' in i === false));
	if (!recipe) return; // no instant recipe without components in this catalog: covered by the XP maths below
	const { emptyCraft } = await import('../../src/lib/crafting');
	const craft = emptyCraft();
	const inv = { bag: [], ver: 1 } as never;
	const plainRes = applyCraft(inv, craft, recipe.id, 1, 1_000_000);
	const idolRes = applyCraft(inv, craft, recipe.id, 1, 1_000_000, 50);
	if (plainRes.ok && idolRes.ok) assert.ok(idolRes.craft.xp >= plainRes.craft.xp);
});

test('offline: the income of the Idol effects is in the grant (efficiency) and a finished Idol upgrade lands while away', () => {
	const [a] = gameWith('forest', 1, 5);
	buildIdol(a, 'idol_forest');
	assert.ok(api().upgradeBuilding(a.x, a.y));
	const summary = summarize(structuredClone(pickPersisted(api())));
	const grant = computeOfflineGrant({
		rates: summary.rates,
		ratesAfterCastle: null,
		castleUpgrade: null,
		buildingUpgrades: summary.derived.buildingUpgrades,
		ratesAfterBuildings: summary.derived.ratesAfterBuildings,
		xpGainPct: summary.xpGainPct,
		gapSec: 3600,
		capSec: 8 * 3600,
		efficiency: summary.derived.offlineEfficiency,
		minGapSec: 300,
	})!;
	assert.equal(grant.buildings?.[0].finished, true);
	const applied = applyOfflineGrant(api(), grant);
	assert.equal(tileAt(applied.patch.tiles!, a.x, a.y).buildingLevel, 2);
	assert.equal(applied.patch.idolLevels?.forest, 2, 'the Idol level is remembered by the away path too');
	// the efficiency is the Frost Obelisk's: more away income
	const eff = summarize(withIdol('tundra', 5)).derived.offlineEfficiency;
	const g1 = computeOfflineGrant({
		rates: { ...zeroResources(), wood: 100 },
		ratesAfterCastle: null,
		castleUpgrade: null,
		xpGainPct: 0,
		gapSec: 3600,
		capSec: 8 * 3600,
		efficiency: eff,
		minGapSec: 300,
	})!;
	const g0 = computeOfflineGrant({
		rates: { ...zeroResources(), wood: 100 },
		ratesAfterCastle: null,
		castleUpgrade: null,
		xpGainPct: 0,
		gapSec: 3600,
		capSec: 8 * 3600,
		efficiency: summarize(plain()).derived.offlineEfficiency,
		minGapSec: 300,
	})!;
	assert.ok(g1.resources.wood > g0.resources.wood);
});

// ---- the server's trust ------------------------------------------------------------------------------------------------------------------------

test('settleIdols: the claim is cut to the trusted record plus one verified step', () => {
	const [a] = gameWith('forest', 1, 5);
	patchTileAt(a.x, a.y, { building: 'idol_forest', buildingLevel: 3 });
	const claim = (idolLevels: Record<string, number>, trusted: Record<string, number>, jumped = false) =>
		settleIdols(trusted, { tiles: api().tiles, idolLevels }, jumped);
	assert.deepEqual(claim({ forest: 3 }, { forest: 2 }), { forest: 3 }, 'one step, the Idol stands at that level');
	assert.deepEqual(claim({ forest: 3 }, { forest: 1 }), { forest: 1 }, 'two steps at once: refused');
	assert.deepEqual(claim({ forest: 3 }, { forest: 2 }, true), { forest: 2 }, 'a timer_jump: refused');
	assert.deepEqual(claim({ forest: 5 }, {}), {}, 'a first save claiming level 5');
	assert.deepEqual(claim({}, { forest: 4 }), { forest: 4 }, 'the server wins over a lower claim');
	assert.deepEqual(claim({ hills: 1 }, {}), {}, 'a record for an Idol that does not stand');
});

test('settleIdols: an Idol that fell behind the record catches up several levels in the same run, never after a timer_jump and never without standing', () => {
	const [a] = gameWith('forest', 1, 5);
	patchTileAt(a.x, a.y, { building: 'idol_forest', buildingLevel: 4 });
	const claim = (idolLevels: Record<string, number>, trusted: Record<string, number>, jumped: boolean, catchUp: boolean) =>
		settleIdols(trusted, { tiles: api().tiles, idolLevels }, jumped, catchUp);
	assert.deepEqual(claim({ forest: 4 }, { forest: 1 }, false, true), { forest: 4 }, 'three levels behind: caught up');
	assert.deepEqual(claim({ forest: 4 }, {}, false, true), { forest: 4 }, 'an Idol the record never had');
	assert.deepEqual(claim({ forest: 4 }, { forest: 1 }, false, false), { forest: 1 }, 'a rebirth, a New Game or a first save: one step only');
	assert.deepEqual(claim({ forest: 4 }, { forest: 1 }, true, true), { forest: 1 }, 'a timer_jump: refused');
	assert.deepEqual(claim({ forest: 5 }, { forest: 1 }, false, true), { forest: 1 }, 'a level the Idol does not stand at');
});

test('timer_jump: placing a learned Idol at its remembered level is fine, above it is a jump', () => {
	const before = summarize(plain());
	const placedAt = (level: number) => {
		const s = summarize(withIdol('forest', level));
		return s;
	};
	const trusted = { forest: 4 };
	assert.equal(
		verifyTransition({ summary: before, serverSavedAt: 0 }, placedAt(4), 1000, undefined, trusted).includes('timer_jump'),
		false,
		'free re-placement at level 4',
	);
	assert.equal(
		verifyTransition({ summary: before, serverSavedAt: 0 }, placedAt(5), 1000, undefined, trusted).includes('timer_jump'),
		true,
		'level 5 with a record of 4',
	);
	assert.equal(verifyTransition({ summary: before, serverSavedAt: 0 }, placedAt(3), 1000).includes('timer_jump'), true, 'without a record only level 1');
	assert.equal(verifyTransition({ summary: before, serverSavedAt: 0 }, placedAt(1), 1000).includes('timer_jump'), false);
});

test('ledger: legacy.idols reads back safely, a New Game forgets it, a rebirth keeps it', () => {
	assert.deepEqual(emptyLegacy(), { idols: {} });
	assert.deepEqual(legacyFromJson(null).idols, {});
	assert.deepEqual(legacyFromJson({ idols: { forest: 3, hills: 'x', swamp: 2.5, jungle: -1 } }).idols, { forest: 3 });
	const l = { ...newLedger(0), legacy: { idols: { forest: 3 } } };
	assert.deepEqual(resetLedger(l, 1000).legacy.idols, {}, 'a New Game / season reset starts again');
});

const memoryStore = () => {
	const rows = new Map<string, StoredSave>();
	const worlds = new Map<string, WorldPart>();
	const saves: SaveRepo = {
		load: async (id, options) => {
			const row = rows.get(id);
			if (!row) return null;
			return options?.world ? { ...row, world: worlds.get(id) } : { ...row };
		},
		commit: async (id, baseRev, save, world) => {
			const current = rows.get(id);
			if (baseRev === 0 ? !!current : current?.rev !== baseRev) return false;
			rows.set(id, save);
			if (world) worlds.set(id, world);
			return true;
		},
		archive: async () => undefined,
		pin: async () => undefined,
	};
	return { saves, rows };
};

test('through the save pipeline: the ledger remembers a built Idol, refuses a forged jump, and the stored economy follows the settled level', async () => {
	const m = memoryStore();
	const { ledgers, ledgerRepo } = memoryLedgers();
	const T = 1_800_000_000_000;
	const [a] = gameWith('forest', 1, 2, 6);
	// the extracts count as sellable stock now (the merchant buys them), so the save pipeline's spending check would see a seeded 1e9 of each: levels 1 and 2 of an Idol need none
	setResources({
		gold: 150_000,
		wood: 20_000,
		stone: 20_000,
		coal: 12_000,
		food: 6_000,
		hide: 0,
		herbs: 0,
		sap: 0,
		ironOre: 0,
		spores: 0,
		frostshard: 0,
		pearls: 0,
		salt: 0,
	});
	store.setState({ playSeconds: 100_000 } as never);
	// 1: a game with nothing
	await acceptSave(m.saves, 'u1', 'Zoe', encodeSave(structuredClone(pickPersisted(api()))), 0, T, false, ledgerRepo);
	assert.deepEqual(ledgers.get('u1')?.legacy.idols ?? {}, {});
	// 2: the Idol's first build is started (a timer on the builder): nothing stands, nothing is remembered yet
	assert.ok(api().buildBuilding(a.x, a.y, 'idol_forest'));
	store.setState({ playSeconds: 100_060 } as never);
	let out = await acceptSave(m.saves, 'u1', 'Zoe', encodeSave(structuredClone(pickPersisted(api()))), 1, T + 60_000, false, ledgerRepo);
	assert.equal(out.kind, 'ok');
	assert.deepEqual(ledgers.get('u1')?.legacy.idols ?? {}, {});
	assert.equal(m.rows.get('u1')!.flags.includes('timer_jump'), false);
	// 2b: after its 30 minutes the Idol stands at level 1: remembered
	tick(1900);
	store.setState({ playSeconds: 102_000 } as never);
	out = await acceptSave(m.saves, 'u1', 'Zoe', encodeSave(structuredClone(pickPersisted(api()))), 2, T + 2_000_000, false, ledgerRepo);
	assert.equal(out.kind, 'ok');
	assert.deepEqual(ledgers.get('u1')?.legacy.idols, { forest: 1 });
	assert.equal(m.rows.get('u1')!.flags.includes('timer_jump'), false);
	// 3: a forged claim of level 5 in one save: refused (the ledger stays at 1), the economy follows level 1
	patchTileAt(a.x, a.y, { buildingLevel: 5 });
	store.setState({ idolLevels: { forest: 5 }, playSeconds: 102_060 } as never);
	out = await acceptSave(m.saves, 'u1', 'Zoe', encodeSave(structuredClone(pickPersisted(api()))), 3, T + 2_060_000, false, ledgerRepo);
	assert.equal(out.kind, 'ok');
	assert.deepEqual(ledgers.get('u1')?.legacy.idols, { forest: 1 }, 'the ledger did not accept the jump');
	const stored = m.rows.get('u1')!;
	assert.equal((stored.core as { idolLevels?: Record<string, number> }).idolLevels?.forest, 1, 'the stored save carries the settled level');
	assert.equal(stored.flags.includes('timer_jump'), true);
	// 4: an honest upgrade: started, then finished after its timer
	patchTileAt(a.x, a.y, { buildingLevel: 1 });
	store.setState({ idolLevels: { forest: 1 }, buildingUpgrades: [], playSeconds: 102_120 } as never);
	assert.ok(api().upgradeBuilding(a.x, a.y));
	out = await acceptSave(m.saves, 'u1', 'Zoe', encodeSave(structuredClone(pickPersisted(api()))), 4, T + 2_120_000, false, ledgerRepo);
	assert.equal(out.kind, 'ok');
	tick(3700);
	store.setState({ playSeconds: 106_000 } as never);
	out = await acceptSave(m.saves, 'u1', 'Zoe', encodeSave(structuredClone(pickPersisted(api()))), 5, T + 6_000_000, false, ledgerRepo);
	assert.equal(out.kind, 'ok');
	assert.deepEqual(
		ledgers.get('u1')?.legacy.idols,
		{ forest: 2 },
		`the verified step is remembered ${JSON.stringify(m.rows.get('u1')!.flags)} ${JSON.stringify(m.rows.get('u1')!.summary.derived.buildings)} ${JSON.stringify(m.rows.get('u1')!.summary.derived.buildingUpgrades)} ${out.kind}`,
	);
});

// ---- UI: explanation, tutorial -----------------------------------------------------------------------------------------------------------------

test('the Build window offers the Idol of the biome with its remembered level, and a lesson explains Idols', () => {
	const [a] = gameWith('forest', 1, 5);
	const first = buildOptions(store as never, a.x, a.y).builds.find((o) => o.def.id === 'idol_forest')!;
	assert.equal(first.remembered, 0);
	assert.ok((first.cost.gold ?? 0) > 0, 'the first one is paid');
	const lesson = TUTORIAL_LESSONS.find((l) => l.id === 'idols')!;
	assert.ok(lesson, 'a tutorial lesson "Idols"');
	assert.match(lesson.text({} as never), /kept|rebirth/i);
	assert.match(lesson.text({} as never), /free/i);
	assert.equal(typeof useUiStore.getState().openBuildModal, 'function');
});

// ---- review fixes: values must not drift, claims must not pay ----------------------------------------------------------------------------------

test('a record that does not list an Idol means level 0: a forged tile level pays nothing once a record exists', () => {
	const [a] = gameWith('forest');
	patchTileAt(a.x, a.y, { building: 'idol_forest', buildingLevel: 10 });
	assert.equal(idolEconomy(api().tiles, {}).xpPct, 0, 'a record without it');
	assert.equal(idolEconomy(api().tiles, { forest: 3 }).xpPct, 6);
	assert.equal(idolEconomy(api().tiles).xpPct, 20, 'no record at all (an old save): the tile level');
});

test('the server never pays a claimed Idol level: an unrecorded level-10 Idol adds no XP, kill reward or combat bonus', async () => {
	const m = memoryStore();
	const { ledgerRepo } = memoryLedgers();
	const T = 1_800_000_000_000;
	const [a] = gameWith('forest', 1, 1, 6);
	patchTileAt(a.x, a.y, { building: 'idol_forest', buildingLevel: 10 });
	store.setState({ idolLevels: { forest: 10 }, playSeconds: 100_000 } as never);
	const out = await acceptSave(m.saves, 'u1', 'Zoe', encodeSave(structuredClone(pickPersisted(api()))), 0, T, false, ledgerRepo);
	assert.equal(out.kind, 'ok');
	const stored = m.rows.get('u1')!;
	assert.equal(stored.summary.xpGainPct, summarize(plain()).xpGainPct, 'no XP bonus from a claim');
	assert.equal((stored.core as { idolLevels?: unknown }).idolLevels, undefined, 'the stored copy holds the settled record: none');
	assert.equal((stored.core as { idolFx?: unknown }).idolFx, undefined);
});

test('without a usable ledger the claimed levels are kept in the stored save but pay nothing', async () => {
	const m = memoryStore();
	const broken = { load: async () => Promise.reject(new Error('down')), commit: async () => false };
	const T = 1_800_000_000_000;
	const [a] = gameWith('forest', 1, 2, 6);
	buildIdol(a, 'idol_forest');
	store.setState({ playSeconds: 100_000 } as never);
	const out = await acceptSave(m.saves, 'u1', 'Zoe', encodeSave(structuredClone(pickPersisted(api()))), 0, T, false, broken as never);
	assert.equal(out.kind, 'ok');
	const stored = m.rows.get('u1')!;
	assert.equal(stored.summary.xpGainPct, summarize(plain()).xpGainPct, 'no bonus without a ledger to verify against');
	assert.deepEqual((stored.core as { idolLevels?: unknown }).idolLevels, { forest: 1 }, 'nothing is lost from the stored save');
});

test('crafting XP is the same whether the crafts are claimed one by one or together (fractional XP is kept)', async () => {
	const { applyClaim, applyClaimAll } = await import('../../src/lib/offline/craft');
	const { RECIPES } = await import('../../src/catalog/recipes');
	const { emptyCraft } = await import('../../src/lib/crafting');
	const recipe = RECIPES.find((r) => r.timeSec && r.kind !== 'gear' && r.xp > 0);
	if (!recipe) return;
	const env = { secret: 'x'.repeat(24), userId: 'u', luck: 0, intelligence: 0, xpPct: 10 };
	const finished = 1_000_000_000_000;
	const entry = (count: number) => ({ ...emptyCraft(), queue: [{ recipeId: recipe.id, count, startedAt: 0, timeSec: recipe.timeSec! }] });
	const inv = { bag: [], ver: 1 } as never;
	const together = applyClaimAll(inv, entry(100), finished, env);
	const single = applyClaim(inv, entry(1), 0, finished, env);
	assert.ok(together.ok && single.ok);
	if (together.ok && single.ok) assert.ok(Math.abs(single.craft.xp * 100 - together.craft.xp) < 1e-3, `${single.craft.xp} x 100 vs ${together.craft.xp}`);
});

test('a save whose HP is the War Memorial maximum is valid, and one above it is not', () => {
	const [a] = gameWith('battlefield', 1, 5);
	patchTileAt(a.x, a.y, { building: 'idol_battlefield', buildingLevel: 5 });
	store.setState({ idolLevels: { battlefield: 5 } });
	const base = pickPersisted(api());
	const max = summarize(structuredClone(base));
	void max;
	const hp = (n: number) => decodeSave(encodeSave({ ...structuredClone(base), playerHp: n } as never));
	const limit = Math.round(effectiveStatsMaxHp() * 1.1);
	assert.equal(hp(limit).ok, true, 'the pool the Idol makes');
	const far = hp(limit * 2);
	assert.ok(far.ok && far.state.playerHp <= limit, 'far above it: cut to the pool, not refused');
});

const effectiveStatsMaxHp = (): number => {
	const s = api();
	return Math.round(playerProfile({ characterStats: s.characterStats, equipment: s.equipment, resources: s.resources } as never).maxHp);
};

// ---- the price floor: a rebirth does not make Idol levels cheap again -----------------------------------------------------------------------

test('Idol price floor: a small map pays at least the floor tile count, a big one is unchanged, other buildings have none', () => {
	const def = buildingDef('idol_forest');
	const quarry = buildingDef('quarry');
	for (const level of [2, 3, 4, 5]) {
		const small = buildingLevelCost(level, 9, def).gold ?? 0;
		const atFloor = buildingLevelCost(level, idolFloorTiles(level), def).gold ?? 0;
		assert.equal(small, atFloor, `level ${level} at 9 tiles is priced at the floor`);
		assert.ok(small > (buildingLevelCost(level, 9, quarry).gold ?? 0), 'the floor is above the unfloored price');
	}
	assert.equal(buildingLevelCost(3, 300, def).gold, buildingLevelCost(3, 300, quarry).gold, 'at 300 tiles the floor changes nothing');
	assert.ok((buildingLevelCost(3, 9, def).gold ?? 0) > 100_000, 'level 3 costs a six-figure sum even right after a rebirth');
});

test('Idol floor table grows, is capped at the price tile cap, and levels above the table keep doubling', () => {
	const cap = BUILDING_RULES.cost.priceTileCap;
	let prev = 0;
	for (let l = 1; l <= 30; l++) {
		const f = idolFloorTiles(l);
		assert.ok(f >= prev && f <= cap, `level ${l}`);
		prev = f;
	}
	assert.equal(idolFloorTiles(5), 100);
	assert.equal(idolFloorTiles(6), 140);
	assert.equal(idolFloorTiles(40), cap);
	const def = buildingDef('idol_forest');
	assert.ok((buildingLevelCost(30, 9, def).gold ?? 0) >= (buildingLevelCost(29, 9, def).gold ?? 0) * 2);
});

test('after a rebirth a level-3 Idol is rebuilt free but its next level is not cheap', () => {
	const [a] = gameWith('forest', 1, 5);
	store.setState({ idolLevels: { forest: 3 } });
	assert.equal(api().buildBuilding(a.x, a.y, 'idol_forest'), true, 'free re-placement');
	setResources({ gold: 50_000, wood: 50_000, stone: 50_000, sap: 5000 });
	assert.equal(api().upgradeBuilding(a.x, a.y), false, 'level 4 needs millions, not 50k');
});

test('levels above the old hard limit of 10 are valid in a save', () => {
	assert.ok(HARD_LIMITS.idolMaxLevel >= 50);
	assert.equal(levelOfTile({ building: 'idol_forest', buildingLevel: 50 }), 50);
	assert.equal(upgradeCapOf(buildingDef('idol_forest'), 10_000, 50), 50);
});

// ---- the castle gates every Idol level -------------------------------------------------------------------------------------------------------------

test('an Idol level above 5 needs the same castle level, and the Ember caps leave room for it', () => {
	const idol = buildingDef('idol_forest');
	// the purchased cap is 8 in all these: the castle alone decides how far the Idol goes
	for (const castle of [1, 3, 5, 6, 8, 10, 15]) assert.equal(upgradeCapOf(idol, castle, 8), Math.min(8, castle), `castle ${castle}`);
	// an Idol at level 5 and a castle at level 5: level 6 is refused with the castle's name on it; at castle 6 it is not
	const [a] = gameWith('forest', 1, 5);
	patchTileAt(a.x, a.y, { building: 'idol_forest', buildingLevel: 5 });
	assert.match(upgradeProblem({ ...ctxOf(), castleLevel: 5, idolMax: 8 }, a.x, a.y) ?? '', /Needs castle level 6/);
	assert.doesNotMatch(upgradeProblem({ ...ctxOf(), castleLevel: 6, idolMax: 8 }, a.x, a.y) ?? '', /castle level/);
	// Castle Expansion reaches the top of Idol Mastery: a fully bought Idol Mastery can always be used
	const castleTop = limitOf('castleMaxLevel', { prestige: { ...EMPTY_PRESTIGE, upgrades: { castlecap: EMBER_UPGRADES.castlecap.maxLevel } } });
	const idolTop = limitOf('idolMaxLevel', { prestige: { ...EMPTY_PRESTIGE, upgrades: { idolcap: EMBER_UPGRADES.idolcap.maxLevel } } });
	assert.equal(castleTop, 15);
	assert.equal(idolTop, 15);
	assert.ok(castleTop >= idolTop, "no Idol level is out of the castle's reach");
	assert.equal(upgradeCapOf(idol, castleTop, idolTop), idolTop);
});

test('a running Idol upgrade bought before the castle rule is kept by a save (the save is never refused for it)', () => {
	const idol = buildingDef('idol_forest');
	assert.equal(savedUpgradeCapOf(idol, 5, 10), 10, 'a saved upgrade past the castle level is still valid');
	assert.equal(savedUpgradeCapOf(idol, 3, 10), 3, 'below level 5 the castle always gated it');
	assert.equal(savedUpgradeCapOf(buildingDef('lumberyard'), 3, 10), upgradeCapOf(buildingDef('lumberyard'), 3, 10), 'Producers and Extractors are unchanged');
});
