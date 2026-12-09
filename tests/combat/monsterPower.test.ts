import test from 'node:test';
import assert from 'node:assert/strict';
import { STARTER_EQUIPMENT } from '../../src/config/itemCatalog';
import { COMBAT, MONSTERS } from '../../src/config/combatConfig';
import { atItemLevel, simSetup, spentCharacter } from '../../src/lib/fightSim';
import { STRONG_KIT } from '../builders';
import { rebirthLevelBonus, rollSpawnLevel, spawnLevelRange } from '../../src/lib/monsters';
import { playerProfile } from '../../src/lib/offline/profile';
import { powerPush, winChanceAt } from '../../src/lib/offline/spawnWeights';
import type { PlayerProfile } from '../../src/lib/offline/fightTypes';
import type { MonsterType } from '../../src/types/game';

// IDL-433: normal monsters spawn a few levels higher for a player the whole window cannot challenge; bounded, and never for a player the window still challenges.

const profileOf = (equipment: Parameters<typeof simSetup>[0]['equipment'], level: number, character = spentCharacter({})): PlayerProfile =>
	playerProfile(simSetup({ equipment, character, level, monsters: [], seed: 'w' }).stored.core as Record<string, unknown>);
const rookie = () => profileOf(STARTER_EQUIPMENT, 1);
const titan = () => profileOf(atItemLevel(STRONG_KIT, 60), 80, spentCharacter({ strength: 40, vitality: 30, dexterity: 15 }));
const RAT: MonsterType = 'thistleBoar';

test('without a push the roll is exactly the one it always was', () => {
	for (let id = 1; id <= 200; id++)
		for (const castle of [1, 5, 9])
			assert.equal(rollSpawnLevel(RAT, castle, id, id % 30, undefined, id % 4), rollSpawnLevel(RAT, castle, id, id % 30, undefined, id % 4, 0));
});

test('a push lifts the roll and the cap by exactly that many levels, never more than powerPushMax', () => {
	const most = COMBAT.spawn.powerPushMax;
	for (let id = 1; id <= 200; id++) {
		const plain = rollSpawnLevel(RAT, 9, id, 0, undefined, 2);
		assert.equal(rollSpawnLevel(RAT, 9, id, 0, undefined, 2, 3), plain + 3);
		assert.equal(rollSpawnLevel(RAT, 9, id, 0, undefined, 2, 99), plain + most);
		assert.equal(rollSpawnLevel(RAT, 9, id, 0, undefined, 2, -5), plain);
	}
	assert.ok(rollSpawnLevel(RAT, 99, 1, 0, undefined, 0, most) <= MONSTERS[RAT].spawnWindow.cap + rebirthLevelBonus(0) + most);
});

test('a player the window still challenges gets no push', () => {
	assert.equal(powerPush(rookie(), RAT, 1), 0);
	assert.equal(powerPush(rookie(), RAT, 9, 3), 0);
});

test('a far stronger player gets a bounded push, and still wins safely at the pushed level', () => {
	const hero = titan();
	const push = powerPush(hero, RAT, 5);
	assert.ok(push > 0, 'the push applies to a player who outclasses the window');
	assert.ok(push <= COMBAT.spawn.powerPushMax);
	const { max } = spawnLevelRange(RAT, 5);
	assert.ok(winChanceAt(hero, RAT, max + push) >= COMBAT.auto.safeWinChance, 'the pushed top of the window is still a safe win');
});

test('the push is measured from the top of the window at the tile, so a far tile adds no push on top of its danger levels', () => {
	const hero = titan();
	const near = powerPush(hero, RAT, 5);
	for (let extra = 0; extra <= 20; extra++) assert.ok(powerPush(hero, RAT, 5, 0, extra) <= near, `danger ${extra} never adds push`);
	assert.equal(powerPush(rookie(), RAT, 1, 0, 3), 0);
});
