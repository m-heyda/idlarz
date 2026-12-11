import assert from 'node:assert/strict';
import test from 'node:test';
import { ITEM_CATALOG } from '../../src/catalog';
import { LADDER } from '../../src/catalog/items/ladder';
import { STAT_RULES } from '../../src/config/combatConfig';
import { STARTER_EQUIPMENT } from '../../src/config/itemCatalog';
import { gearBossTimerSec, gearBuildTimePct, gearIncome, gearTileDiscountPct } from '../../src/lib/gearEconomy';
import { aggregateStats } from '../../src/lib/inventory';
import { plainItem } from '../../src/lib/itemInstance';
import { playerProfile } from '../../src/lib/offline/profile';
import { bossClockSec } from '../../src/lib/offline/winChance';
import { effectiveTileDiscount } from '../../src/utils/game/rebirth';
import { calculateResourceBreakdown } from '../../src/utils/game/income';
import { api, freshGame } from '../helpers';
import { withSetBonus } from '../setBonus';
import type { Equipment, EquipmentSlot } from '../../src/types/game';

// IDL-176: the economy stats of the ladder's gear. Build Speed (hands, chest), Tile Discount (cape, neck) and Boss Timer (head, shoulder) are fixed base stats from G4 on, each total capped where it is read.

const worn = (grade: 'G3' | 'G4' | 'G6'): Equipment => {
	const eq: Equipment = {};
	const cells: [EquipmentSlot, keyof (typeof LADDER)['G4']][] = [
		['head', 'head'],
		['shoulder', 'shoulder'],
		['chest', 'chest'],
		['hands', 'hands'],
		['cape', 'cape'],
		['neck', 'neck'],
	];
	for (const [slot, cell] of cells) eq[slot] = plainItem(LADDER[grade][cell]!);
	return eq;
};
/** Gear past every cap: the G6 row (six Obsidian pieces) with a set bonus that adds far more than any cap (the sets' own pieces stopped overshooting once they dropped at their boss's level) */
const OVER = { buildSpeed: 100, tileDiscount: 100, bossTimer: 100, farmYield: 100 };
const overCap = <T>(fn: (eq: Equipment) => T): T => withSetBonus('obsidian', 6, OVER, () => fn(worn('G6')));
const stat = (id: string, key: 'buildSpeed' | 'farmYield' | 'tileDiscount' | 'bossTimer') => ITEM_CATALOG[id]?.stats?.[key] ?? 0;

test('the ladder gives each stat to its slots from G4 on, and G3 and below stay without them', () => {
	for (const grade of ['G4', 'G6'] as const) {
		assert.ok(stat(LADDER[grade].hands!, 'buildSpeed') > 0 && stat(LADDER[grade].chest!, 'buildSpeed') > 0);
		assert.ok(stat(LADDER[grade].cape!, 'tileDiscount') > 0 && stat(LADDER[grade].neck!, 'tileDiscount') > 0);
		assert.ok(stat(LADDER[grade].head!, 'bossTimer') > 0 && stat(LADDER[grade].shoulder!, 'bossTimer') > 0);
		assert.equal(stat(LADDER[grade].legs!, 'buildSpeed'), 0, 'no other slot carries them');
	}
	assert.ok(stat(LADDER.G6.hands!, 'buildSpeed') > stat(LADDER.G4.hands!, 'buildSpeed'), 'a higher grade gives more');
	for (const key of ['buildSpeed', 'tileDiscount', 'bossTimer'] as const) assert.equal(aggregateStats(worn('G3'))[key], 0, `G3 gear has no ${key}`);
});

test('Build Speed joins the build time bucket and stops at its cap', () => {
	assert.equal(gearBuildTimePct({}), 0);
	const g6 = gearBuildTimePct(worn('G6'));
	assert.ok(g6 > 0 && g6 < STAT_RULES.buildSpeedCap, `G6 gives ${g6} %`);
	overCap((eq) => {
		assert.ok(aggregateStats(eq).buildSpeed > STAT_RULES.buildSpeedCap, 'the gear overshoots the cap');
		assert.equal(gearBuildTimePct(eq), STAT_RULES.buildSpeedCap);
	});
});

test('Tile Discount adds to the tile discount, under its gear cap and the tile discount cap', () => {
	const stats = { tileCostDiscount: 0 };
	const base = effectiveTileDiscount(stats, undefined, undefined, undefined);
	assert.equal(effectiveTileDiscount(stats, undefined, undefined, undefined, {}), base, 'no gear, no change');
	const withGear = effectiveTileDiscount(stats, undefined, undefined, undefined, worn('G6'));
	assert.ok(withGear > base, 'worn gear lowers the price');
	assert.equal(withGear - base, gearTileDiscountPct(worn('G6')));
	overCap((eq) => assert.equal(gearTileDiscountPct(eq), STAT_RULES.tileDiscountGearCap));
	assert.equal(gearTileDiscountPct(undefined), 0);
});

test('Boss Timer reaches the profile, the fight clock and the win estimate, and only when worn', () => {
	const core = (equipment: Equipment) => ({ equipment, characterStats: { availablePoints: 0 }, level: { level: 1, progress: 0 }, bag: [] }) as never;
	const plain = playerProfile(core(STARTER_EQUIPMENT));
	assert.equal('bossTimerSec' in plain, false, 'no gear, no new field');
	const profile = playerProfile(core(worn('G6')));
	assert.equal(profile.bossTimerSec, gearBossTimerSec(worn('G6')));
	overCap((eq) => assert.equal(gearBossTimerSec(eq), STAT_RULES.bossTimerCapSec));
	// a boss's clock is its own limit plus the seconds the gear adds; a monster with no clock has none
	assert.equal(bossClockSec('bossGreatAuroch', { bossTimerSec: 5 })! - bossClockSec('bossGreatAuroch', {})!, 5);
	assert.equal(bossClockSec('thistleBoar', { bossTimerSec: 5 }), undefined, 'a normal monster has no clock');
});

test('Farm Yield (hands) raises the farm products and nothing else, and stops at its cap', () => {
	assert.ok(stat(LADDER.G4.hands!, 'farmYield') > 0 && stat(LADDER.G6.hands!, 'farmYield') > stat(LADDER.G4.hands!, 'farmYield'));
	assert.equal(stat(LADDER.G3.hands!, 'farmYield'), 0, 'G3 and below have none');
	assert.equal(stat(LADDER.G6.chest!, 'farmYield'), 0, 'only the hands carry it');
	assert.deepEqual(gearIncome({}), { incomePct: 0, farmYieldPct: 0 });
	overCap((eq) => assert.equal(gearIncome(eq).farmYieldPct, STAT_RULES.farmYieldCap));
	freshGame();
	const s = api();
	const at = (gear: Parameters<typeof calculateResourceBreakdown>[6]) =>
		calculateResourceBreakdown(s.tiles, s.characterStats, { chicken: 5, cow: 3 }, s.prestige, s.farmUpgrades, s.merchantUpgrades, gear);
	const plain = at(0);
	const yielded = at({ incomePct: 0, farmYieldPct: 10 });
	assert.ok(plain.meat.total > 0, 'the test farm produces meat');
	assert.ok(Math.abs(yielded.meat.total / plain.meat.total - 1.1) < 1e-9, 'farm products grow by 10 %');
	assert.equal(yielded.gold.total, plain.gold.total, 'gold is not a farm product');
	assert.equal(yielded.wood.total, plain.wood.total);
	assert.deepEqual(at({ incomePct: 0, farmYieldPct: 0 }).meat, plain.meat, 'a plain number is the Income % alone');
});
