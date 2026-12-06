import test from 'node:test';
import assert from 'node:assert/strict';
import { MONSTERS } from '../../src/config/combatConfig';
import { PLAYER_CLASS_ORDER } from '../../src/config/playerClasses';
import { LAVA_HEROES, rebirthHeroInput, simulateMany } from '../../src/lib/fightSim';
import { spawnLevelRange } from '../../src/lib/monsters';
import type { MonsterType } from '../../src/types/game';

// The last boss is killable (owner 2026-12-06): the rebirth-5 heroes of `REBIRTH_HEROES` (lib/fightSim.ts) against the Battlefield at the
// levels a player meets it after five rebirths. The full table is docs/generated/monster-ladder.md ("Rebirth 5").

const REBIRTHS = 5;
const WARLORD: MonsterType = 'bossCinderWarlord';
const entry = (type: MonsterType) => spawnLevelRange(type, 1, REBIRTHS).min;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const winRates = (hero: 'steady' | 'strong', type: MonsterType, level: number, runs: number) =>
	PLAYER_CLASS_ORDER.map(
		(cls) => simulateMany({ ...rebirthHeroInput(hero, cls), monster: { type, level } }, runs, `r5t-${type}-${level}-${hero}-${cls}`).winRate,
	);

test('the Cinder Warlord is no wall: the steady rebirth-5 hero beats him within a few tries, never every time', () => {
	const rates = winRates('steady', WARLORD, entry(WARLORD), 12);
	assert.ok(mean(rates) >= 0.25 && mean(rates) <= 0.9, `mean win rate ${mean(rates)}`);
	assert.ok(
		rates.every((r) => r > 0),
		`every class wins some: ${rates}`,
	);
});

test('the strong rebirth-5 hero wins most fights against the Warlord, also where he stands at castle 6', () => {
	assert.ok(
		winRates('strong', WARLORD, entry(WARLORD), 8).every((r) => r >= 0.9),
		'castle 1',
	);
	assert.ok(mean(winRates('strong', WARLORD, spawnLevelRange(WARLORD, 6, REBIRTHS).max, 8)) >= 0.75, 'castle 6');
});

test('the Battlefield normals are farmable: the steady hero wins every one at the level it appears at', () => {
	const normals = (Object.keys(MONSTERS) as MonsterType[]).filter((t) => MONSTERS[t].grade === 'normal' && MONSTERS[t].spawn.biomes.includes('battlefield'));
	assert.equal(normals.length, 5);
	for (const type of normals) {
		const r = simulateMany({ ...rebirthHeroInput('steady', 'warrior'), monster: { type, level: entry(type) } }, 4, `r5t-${type}`);
		assert.equal(r.winRate, 1, type);
		assert.ok(r.meanHpLeft >= 0.5, `${type} leaves the hero at least half of the HP`);
	}
});

// The Lava Fields (rebirth 6, IDL-371): the same checks one rebirth later, with the rebirth-6 heroes of `LAVA_HEROES` against the Magma Tyrant and his biome.
const TYRANT: MonsterType = 'bossMagmaTyrant';
const lavaEntry = (type: MonsterType) => spawnLevelRange(type, 1, 6).min;
const lavaRates = (hero: 'steady' | 'strong', type: MonsterType, level: number, runs: number) =>
	PLAYER_CLASS_ORDER.map(
		(cls) => simulateMany({ ...rebirthHeroInput(hero, cls, LAVA_HEROES), monster: { type, level } }, runs, `r6t-${type}-${level}-${hero}-${cls}`).winRate,
	);

test('the Magma Tyrant is beatable: the steady rebirth-6 hero wins some of his fights, never every one on average', () => {
	const rates = lavaRates('steady', TYRANT, lavaEntry(TYRANT), 12);
	assert.ok(mean(rates) >= 0.25 && mean(rates) <= 0.9, `mean win rate ${mean(rates)}`);
	assert.ok(
		rates.every((r) => r > 0),
		`every class wins some: ${rates}`,
	);
});

test('the strong rebirth-6 hero wins most fights against the Tyrant', () => {
	assert.ok(
		lavaRates('strong', TYRANT, lavaEntry(TYRANT), 8).every((r) => r >= 0.9),
		'castle 1',
	);
});

test('the Lava Fields normals are farmable by the steady rebirth-6 hero', () => {
	const normals = (Object.keys(MONSTERS) as MonsterType[]).filter((t) => MONSTERS[t].grade === 'normal' && MONSTERS[t].spawn.biomes.includes('lava'));
	assert.equal(normals.length, 5);
	for (const type of normals) {
		const r = simulateMany({ ...rebirthHeroInput('steady', 'warrior', LAVA_HEROES), monster: { type, level: lavaEntry(type) } }, 4, `r6t-${type}`);
		assert.equal(r.winRate, 1, type);
		assert.ok(r.meanHpLeft >= 0.5, `${type} leaves the hero at least half of the HP`);
	}
});
