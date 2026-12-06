import test from 'node:test';
import assert from 'node:assert/strict';
import { api, growTo, store } from '../helpers';
import { memoryLedgers } from '../builders';
import { pickPersisted, type PersistedGame } from '../../src/lib/sanitizeSave';
import { encodeSave } from '../../src/lib/saveFormat';
import { acceptSave, type SaveRepo, type StatsRow, type StoredSave, type WorldPart } from '../../src/lib/cloudSave/pipeline';
import type { ServiceDeps } from '../../src/lib/offline/service';
import { gambleRequest, syncTickets, type Online } from '../../src/lib/offline/online';
import { gambleStep } from '../../src/lib/offline/gamble';
import { newLedger } from '../../src/lib/offline/ledger';
import { readStats, statsToJson } from '../../src/lib/offline/stats';
import { settleAchievements } from '../../src/lib/offline/achievements';
import { parseGambleBody } from '../../src/lib/gambleParse';
import { GAMBLE } from '../../src/config/gamble';
import {
	gambleDayOf,
	gambleExpectedValue,
	gambleLuckShift,
	gambleNextAt,
	gambleOdds,
	gamblePayout,
	gambleRollsLeft,
	gambleStakeCap,
	gambleStakeOf,
	pickGambleOutcome,
	drawReels,
	gamblePrize,
	resourcePrizeUnits,
} from '../../src/lib/gamble';
import { MONSTER_CHEST } from '../../src/config/monsterChests';
import { MERCHANT_BUY_MULTIPLIER, MERCHANT_RESOURCE_PRICES } from '../../src/config/merchant';
import { ACHIEVEMENTS } from '../../src/catalog/achievements';
import { conditionProgress } from '../../src/lib/deeds';
import { emptyStats } from '../../src/lib/offline/stats';
import { mulberry32 } from '../../src/lib/rng';
import type { GambleReply } from '../../src/lib/offline/types';

// IDL-205: the Merchant's Gambling table. Gold only, the house edge holds for every luck, the stake cap, the cooldown and the daily cap, the sealed roll, the ledger record and the retry of a lost answer.

// ---- the pure rules

test('the wheel adds up to 1 and pays back 0.95 with no luck', () => {
	const sum = GAMBLE.outcomes.reduce((s, o) => s + o.chance, 0);
	assert.ok(Math.abs(sum - 1) < 1e-12, `chances add up to ${sum}`);
	assert.ok(Math.abs(gambleExpectedValue(0) - 0.95) < 1e-12, `EV ${gambleExpectedValue(0)}`);
});

test('the house edge holds for every luck: EV stays below 1, and luck never moves more than the cap', () => {
	const ceiling = 0.95 + 2 * GAMBLE.luckShiftCap;
	assert.ok(ceiling < 1, 'the configured cap keeps the best table under 1');
	let previous = 0;
	for (const luck of [-50, 0, 1, 10, 50, 100, 500, 1_000, 10_000, 1e6, 1e12, Infinity, NaN]) {
		const ev = gambleExpectedValue(luck);
		assert.ok(ev < 1, `luck ${luck}: EV ${ev}`);
		assert.ok(ev <= ceiling + 1e-12, `luck ${luck}: EV ${ev} under the ceiling`);
		const shift = gambleLuckShift(luck);
		assert.ok(shift >= 0 && shift < GAMBLE.luckShiftCap + 1e-15, `luck ${luck}: shift ${shift}`);
		const odds = gambleOdds(luck);
		assert.ok(Math.abs(odds.reduce((s, o) => s + o.chance, 0) - 1) < 1e-12);
		assert.ok(odds.every((o) => o.chance >= 0));
		if (Number.isFinite(luck) && luck >= 0) {
			assert.ok(ev >= previous, 'more luck is never worse');
			previous = ev;
		}
	}
	assert.equal(gambleLuckShift(100), GAMBLE.luckShiftCap / 2, 'half the cap at luckHalf');
});

test('a seeded run of the wheel lands near the stated odds and pays less than it takes', () => {
	const rng = mulberry32(205);
	const n = 200_000;
	let staked = 0;
	let paid = 0;
	const seen: Record<string, number> = {};
	for (let i = 0; i < n; i++) {
		const o = pickGambleOutcome(0, rng);
		seen[o.id] = (seen[o.id] ?? 0) + 1;
		staked += 1000;
		paid += gamblePayout(1000, o);
	}
	for (const o of GAMBLE.outcomes) assert.ok(Math.abs(seen[o.id] / n - o.chance) < 0.005, `${o.id}: ${seen[o.id] / n} vs ${o.chance}`);
	assert.ok(paid / staked < 0.97 && paid / staked > 0.93, `returned ${paid / staked}`);
});

test('payouts are whole gold, rounded down', () => {
	const scraps = GAMBLE.outcomes.find((o) => o.id === 'scraps')!;
	assert.equal(gamblePayout(15, scraps), 7);
	assert.equal(
		gamblePayout(
			15,
			GAMBLE.outcomes.find((o) => o.id === 'bust')!,
		),
		0,
	);
	assert.equal(
		gamblePayout(
			15,
			GAMBLE.outcomes.find((o) => o.id === 'jackpot')!,
		),
		150,
	);
});

test('the stake: a share of the gold, capped at an hour of income with a floor, and nothing under the minimum', () => {
	assert.equal(gambleStakeCap(0), GAMBLE.stakeCapFloor);
	assert.equal(gambleStakeCap(-5), GAMBLE.stakeCapFloor);
	assert.equal(gambleStakeCap(10), 36_000);
	assert.equal(gambleStakeCap(NaN), GAMBLE.stakeCapFloor);
	assert.equal(gambleStakeOf(100_000, 10, 36_000), 10_000);
	assert.equal(gambleStakeOf(1_000_000, 10, 36_000), 36_000, 'capped');
	assert.equal(gambleStakeOf(5_000, 1, 36_000), 50);
	assert.equal(gambleStakeOf(500, 1, 36_000), 0, 'under the minimum stake');
	assert.equal(gambleStakeOf(999, 1, 36_000), 0);
});

test('the clocks: a cooldown after each roll, a daily cap that opens again at the next UTC day', () => {
	const day = 20_000;
	const t = day * 86_400 + 3_600;
	const fresh = { lastAt: 0, day: 0, today: 0 };
	assert.equal(gambleNextAt(fresh, t), 0);
	assert.equal(gambleRollsLeft(fresh, t), GAMBLE.dailyRolls);
	const rolled = { lastAt: t, day, today: 1 };
	assert.equal(gambleNextAt(rolled, t + 1), t + GAMBLE.cooldownSec);
	assert.equal(gambleRollsLeft(rolled, t + 1), GAMBLE.dailyRolls - 1);
	const full = { lastAt: t, day, today: GAMBLE.dailyRolls };
	assert.equal(gambleNextAt(full, t + GAMBLE.cooldownSec), (day + 1) * 86_400, 'used up: the next day');
	assert.equal(gambleRollsLeft(full, t), 0);
	assert.equal(gambleRollsLeft(full, (day + 1) * 86_400), GAMBLE.dailyRolls, 'a new day counts again');
	assert.equal(gambleDayOf((day + 1) * 86_400 - 1), day);
});

test('the body: a roll needs a key and a whole positive stake; no stake is a look', () => {
	assert.deepEqual(parseGambleBody({}), { key: null, stake: undefined });
	assert.deepEqual(parseGambleBody({ key: 'abcdefgh12', stake: 50 }), { key: 'abcdefgh12', stake: 50 });
	assert.equal(parseGambleBody({ key: 'abcdefgh12', stake: 50.5 }), null);
	assert.equal(parseGambleBody({ key: 'abcdefgh12', stake: -5 }), null);
	assert.equal(parseGambleBody({ key: 'short', stake: 50 }), null);
	assert.equal(parseGambleBody({ stake: 50 }), null);
	assert.equal(parseGambleBody({ key: 'abcdefgh12', stake: '50' }), null);
});

test('the record reads back, and a row without it reads as never played', () => {
	assert.equal(readStats({}).gamble, null);
	assert.equal('gamble' in statsToJson(readStats({})), false, 'an empty record is not written');
	const back = readStats(
		statsToJson({
			...readStats({}),
			gamble: { rolls: 3, lastAt: 10, day: 1, today: 2, staked: 300, paid: 200, jackpots: 0, last: { stake: 100, outcome: 'bust', payout: 0, at: 10 } },
		}),
	);
	assert.deepEqual(back.gamble, {
		rolls: 3,
		lastAt: 10,
		day: 1,
		today: 2,
		staked: 300,
		paid: 200,
		jackpots: 0,
		last: { stake: 100, outcome: 'bust', payout: 0, at: 10 },
	});
	assert.equal(readStats({ gamble: 'junk' }).gamble, null);
});

// ---- the server

const memory = () => {
	const rows = new Map<string, StoredSave>();
	const worlds = new Map<string, WorldPart>();
	const stats = new Map<string, StatsRow>();
	const saves: SaveRepo = {
		load: async (id, options) => {
			const row = rows.get(id);
			if (!row) return null;
			return options?.world ? { ...row, world: worlds.get(id) } : { ...row };
		},
		commit: async (id, baseRev, save, world, st) => {
			const current = rows.get(id);
			if (baseRev === 0 ? !!current : current?.rev !== baseRev) return false;
			rows.set(id, save);
			if (world) worlds.set(id, world);
			stats.set(id, st);
			return true;
		},
		archive: async () => undefined,
		pin: async () => undefined,
	};
	const { ledgers, ledgerRepo } = memoryLedgers();
	const deps: ServiceDeps = { saves, ledgers: ledgerRepo, secret: 'test-secret-test-secret' };
	return { saves, ledgerRepo, ledgers, deps };
};

const game = (gold: number): PersistedGame => {
	api().resetGame();
	growTo(30);
	api().tick(1000);
	store.setState({ playSeconds: 1000, resources: { ...api().resources, gold } } as never);
	return structuredClone(pickPersisted(api()));
};

const T0 = 1_800_000_000_000;
const MIN = 60_000;

const ok = <T>(out: Online<T>): T => {
	assert.equal(out.kind, 'ok', JSON.stringify(out));
	return (out as { kind: 'ok'; value: T }).value;
};

const seated = async (gold = 50_000, id = 'u1') => {
	const m = memory();
	await acceptSave(m.saves, id, 'Zoë', encodeSave(game(gold)), 0, T0, false, m.ledgerRepo);
	ok(await syncTickets(m.deps, id, T0 + 1000));
	return m;
};

test('a look tells where the table stands and writes nothing', async () => {
	const m = await seated();
	const before = structuredClone(m.ledgers.get('u1')!);
	const look = ok(await gambleRequest(m.deps, 'u1', null, undefined, T0 + 2000));
	assert.equal(look.ok, true);
	assert.equal(look.outcome, undefined);
	assert.equal(look.status.rollsLeft, GAMBLE.dailyRolls);
	assert.ok(look.status.cap >= GAMBLE.stakeCapFloor);
	assert.ok(look.status.ev < 1);
	assert.equal(m.ledgers.get('u1')!.stats.gamble, before.stats.gamble, 'nothing recorded');
});

test('a roll records the stake as spent and the payout as granted gold, never gems, and the same key is never rolled twice', async () => {
	const m = await seated();
	const gemsBefore = m.ledgers.get('u1')!.gems;
	const goldGranted = m.ledgers.get('u1')!.granted.gold;
	const spentBefore = m.ledgers.get('u1')!.stats.tradeSince.boughtGold;
	const now = T0 + 2000;
	const roll = ok(await gambleRequest(m.deps, 'u1', 'gamble-key-0001', 500, now));
	assert.equal(roll.ok, true);
	assert.ok(roll.outcome);
	assert.equal(roll.stake, 500);
	const face = GAMBLE.outcomes.find((o) => o.id === roll.outcome)!;
	assert.equal(roll.payout, Math.floor(500 * face.mult));
	const ledger = m.ledgers.get('u1')!;
	assert.equal(ledger.stats.tradeSince.boughtGold, spentBefore + 500, 'the stake is spent');
	assert.equal(ledger.granted.gold, goldGranted + roll.payout!, 'the payout is granted');
	assert.equal(ledger.stats.gamble!.rolls, 1);
	assert.equal(ledger.stats.gamble!.staked, 500);
	assert.equal(ledger.stats.gamble!.paid, roll.payout);
	assert.ok(ledger.stats.curiosity.includes('gamble_first'), 'the first roll is recorded for its deed');
	assert.ok(ledger.stats.achievements.includes('gamble_first_roll'), 'the First Wager deed is earned');
	// gems only move by the deed reward the claim pays later, never by the table
	assert.equal(ledger.gems, gemsBefore, 'the table never pays gems');

	const replay = ok(await gambleRequest(m.deps, 'u1', 'gamble-key-0001', 500, now + 5000));
	assert.equal(replay.outcome, roll.outcome, 'a retry of a lost answer gets the same roll');
	assert.equal(replay.payout, roll.payout);
	assert.equal(m.ledgers.get('u1')!.stats.gamble!.rolls, 1, 'not rolled again');
	assert.equal(m.ledgers.get('u1')!.granted.gold, goldGranted + roll.payout!, 'not paid again');
});

test('the cooldown refuses a second roll until it runs out, and a refusal changes nothing', async () => {
	const m = await seated();
	ok(await gambleRequest(m.deps, 'u1', 'gamble-key-0010', 200, T0 + 2000));
	const after = structuredClone(m.ledgers.get('u1')!.stats);
	const early = ok(await gambleRequest(m.deps, 'u1', 'gamble-key-0011', 200, T0 + 2000 + (GAMBLE.cooldownSec - 5) * 1000));
	assert.equal(early.ok, false);
	assert.equal(early.reason, 'cooldown');
	assert.deepEqual(m.ledgers.get('u1')!.stats.gamble, after.gamble);
	assert.equal(m.ledgers.get('u1')!.stats.tradeSince.boughtGold, after.tradeSince.boughtGold);
	const later = ok(await gambleRequest(m.deps, 'u1', 'gamble-key-0012', 200, T0 + 2000 + GAMBLE.cooldownSec * 1000));
	assert.equal(later.ok, true);
	assert.equal(m.ledgers.get('u1')!.stats.gamble!.rolls, 2);
});

test('a stake over the cap, under the minimum or beyond the gold the player can hold is refused', async () => {
	const m = await seated();
	const cap = ok(await gambleRequest(m.deps, 'u1', null, undefined, T0 + 2000)).status.cap;
	assert.equal(ok(await gambleRequest(m.deps, 'u1', 'gamble-key-0020', cap + 1, T0 + 3000)).reason, 'stake');
	assert.equal(ok(await gambleRequest(m.deps, 'u1', 'gamble-key-0021', GAMBLE.minStake - 1, T0 + 4000)).reason, 'stake');
	assert.equal(m.ledgers.get('u1')!.stats.gamble, null, 'nothing rolled');

	// the gold bound: a ledger that has already spent far more than any save could explain refuses even a small stake
	const ledger = m.ledgers.get('u1')!;
	const stored = (await m.saves.load('u1'))!;
	const broke = { ...ledger, stats: { ...ledger.stats, tradeSince: { sold: {}, boughtGold: 1e15, since: (T0 + 5000) / 1000 } } };
	const refused = gambleStep(broke, stored, { secret: 'x', userId: 'u1' }, (T0 + 5000) / 1000, GAMBLE.minStake);
	assert.equal(refused.ok, false);
	if (!refused.ok) assert.equal(refused.reason, 'gold');
});

test('the daily cap: after the last roll of the day the table waits for the next day', async () => {
	const m = await seated();
	const stored = (await m.saves.load('u1'))!;
	const day = gambleDayOf(T0 / 1000);
	let ledger = newLedger(T0);
	let t = day * 86_400 + 60;
	for (let i = 0; i < GAMBLE.dailyRolls; i++) {
		const step = gambleStep(ledger, stored, { secret: 's', userId: 'u1' }, t, 100);
		assert.equal(step.ok, true, `roll ${i + 1}`);
		ledger = step.ledger;
		t += GAMBLE.cooldownSec;
	}
	assert.ok(gambleDayOf(t) === day, 'all of them on one day');
	const over = gambleStep(ledger, stored, { secret: 's', userId: 'u1' }, t, 100);
	assert.equal(over.ok, false);
	if (!over.ok) {
		assert.equal(over.reason, 'daily');
		assert.equal(over.status.nextAt, (day + 1) * 86_400);
	}
	const tomorrow = gambleStep(ledger, stored, { secret: 's', userId: 'u1' }, (day + 1) * 86_400, 100);
	assert.equal(tomorrow.ok, true);
	if (tomorrow.ok) assert.equal(tomorrow.ledger.stats.gamble!.today, 1);
});

test('rolls are sealed: the same player and counter give the same face, another secret or player another sequence', async () => {
	const m = await seated();
	const stored = (await m.saves.load('u1'))!;
	const faces = (secret: string, user: string) => {
		let ledger = newLedger(T0);
		const out: string[] = [];
		for (let i = 0; i < 20; i++) {
			const step = gambleStep(ledger, stored, { secret, userId: user }, 1_000_000 + i * GAMBLE.cooldownSec, 100);
			assert.ok(step.ok);
			if (step.ok) {
				out.push(step.outcome);
				ledger = step.ledger;
			}
		}
		return out.join(',');
	};
	assert.equal(faces('a', 'u1'), faces('a', 'u1'));
	assert.notEqual(faces('a', 'u1'), faces('b', 'u1'));
	assert.notEqual(faces('a', 'u1'), faces('a', 'u2'));
});

test('a jackpot is recorded for its deed', async () => {
	const m = await seated();
	const stored = (await m.saves.load('u1'))!;
	let ledger = newLedger(T0);
	let jackpot: GambleReply['outcome'] | null = null;
	for (let i = 0; i < 3000 && !jackpot; i++) {
		const step = gambleStep(ledger, stored, { secret: 'jackpot-hunt', userId: 'u1' }, 1_000_000 + i * 86_400, 100);
		assert.ok(step.ok);
		if (step.ok) {
			ledger = step.ledger;
			if (step.outcome === 'jackpot') jackpot = step.outcome;
		}
	}
	assert.equal(jackpot, 'jackpot', 'a jackpot within 3000 rolls');
	assert.equal(ledger.stats.gamble!.jackpots, 1);
	assert.ok(ledger.stats.curiosity.includes('gamble_jackpot'));
	const settled = settleAchievements(ledger, stored.summary, T0);
	assert.ok(settled.ledger.stats.achievements.includes('gamble_jackpot'), 'the Jackpot! deed is earned');
	assert.ok(settled.ledger.stats.achievements.includes('gamble_first_roll'));
});

test('ledger and save stay consistent: a stake of the gold the save holds is accepted, then the next save is checked against it', async () => {
	const m = await seated(10_000);
	const roll = ok(await gambleRequest(m.deps, 'u1', 'gamble-key-0100', 1_000, T0 + 2000));
	assert.equal(roll.ok, true);
	// the browser moves its gold by payout - stake, then saves: the save is accepted
	store.setState({ resources: { ...api().resources, gold: 10_000 - 1_000 + roll.payout! } } as never);
	const out = await acceptSave(m.saves, 'u1', 'Zoë', encodeSave(structuredClone(pickPersisted(api()))), 1, T0 + 5 * MIN, false, m.ledgerRepo);
	assert.notEqual((out as { status?: string }).status, 'rejected', JSON.stringify(out).slice(0, 300));
});

// ---- the slot machine

test('the reels always show the face the wheel landed on', () => {
	const rng = mulberry32(7);
	for (let i = 0; i < 5000; i++) {
		const face = GAMBLE.outcomes[i % GAMBLE.outcomes.length];
		const reels = drawReels(face.id, rng);
		const distinct = new Set(reels).size;
		if (face.id === 'bust') assert.equal(distinct, 3, 'a bust is three different symbols');
		if (face.id === 'scraps') assert.equal(distinct, 2, 'scraps is a pair');
		if (face.id === 'double') {
			assert.equal(distinct, 1);
			assert.ok(reels[0] in GAMBLE.doubleSymbols, `double on ${reels[0]}`);
		}
		if (face.id === 'triple') assert.deepEqual(reels, ['gold', 'gold', 'gold']);
		if (face.id === 'jackpot') assert.deepEqual(reels, ['chest', 'chest', 'chest']);
		for (const r of reels) assert.ok(GAMBLE.reelSymbols.includes(r));
	}
});

test('a resource prize is worth no more gold than the payout, at the buy price; a tiny one falls back to gold', () => {
	const double = GAMBLE.outcomes.find((o) => o.id === 'double')!;
	for (const res of ['wood', 'stone', 'coal', 'food'] as const) {
		const prize = gamblePrize(10_000, double, [res, res, res], 50_000);
		assert.equal(prize.gold, 0);
		assert.equal(prize.resource?.key, res);
		assert.equal(prize.resource?.qty, resourcePrizeUnits(20_000, res));
		assert.ok(prize.resource!.qty * MERCHANT_RESOURCE_PRICES[res] * MERCHANT_BUY_MULTIPLIER <= 20_000);
	}
	assert.deepEqual(gamblePrize(10_000, double, ['gold', 'gold', 'gold'], 50_000), { gold: 20_000 });
	const tiny = gamblePrize(10, double, ['wood', 'wood', 'wood'], 50_000);
	assert.ok(tiny.resource || tiny.gold === 20, 'a payout too small for one unit pays gold');
});

test('the Royal chest comes only with a max-bet jackpot, and it cannot lift the return to 1', () => {
	const jackpot = GAMBLE.outcomes.find((o) => o.id === 'jackpot')!;
	const cap = 36_000;
	assert.equal(gamblePrize(cap / 2 - 1, jackpot, ['chest', 'chest', 'chest'], cap).chest, undefined);
	assert.equal(gamblePrize(cap / 2, jackpot, ['chest', 'chest', 'chest'], cap).chest, GAMBLE.jackpotChestItem);
	// a Royal chest pays at most its top minutes of income; the smallest stake that gets one is half the cap, at least half an hour of gold income
	const chestHours = MONSTER_CHEST.tiers.royal.minutes[1] / 60;
	const share = (jackpot.chance * chestHours) / (GAMBLE.jackpotChestMinShare * GAMBLE.stakeCapHours);
	assert.ok(share <= GAMBLE.jackpotChestEvMax, `the chest adds ${share} to the return`);
	assert.ok(gambleExpectedValue(Number.MAX_VALUE) + share < 1, 'even the best table with the chest pays back less than it takes');
});

test('a roll answers with its reels and tallies results and prizes for the deeds', async () => {
	const m = await seated();
	const stored = (await m.saves.load('u1'))!;
	let ledger = newLedger(T0);
	ledger = { ...ledger, inv: m.ledgers.get('u1')!.inv };
	const cap = stored.summary.rates.gold * 3600 > GAMBLE.stakeCapFloor ? Math.floor(stored.summary.rates.gold * 3600) : GAMBLE.stakeCapFloor;
	let chests = 0;
	for (let i = 0; i < 1500; i++) {
		const step = gambleStep(ledger, stored, { secret: 'reels', userId: 'u1' }, 1_000_000 + i * 86_400, cap);
		assert.ok(step.ok);
		if (!step.ok) return;
		assert.equal(step.reels.length, 3);
		if (step.prize.chest) chests += 1;
		ledger = step.ledger;
	}
	const g = ledger.stats.gamble!;
	const faces = ['bust', 'scraps', 'double', 'triple', 'jackpot'].reduce((n, f) => n + (g.tally?.[f] ?? 0), 0);
	assert.equal(faces, 1500, 'every roll counts one face');
	assert.equal(g.tally?.chest ?? 0, chests);
	assert.ok((g.tally?.resource ?? 0) > 0, 'some doubles paid resources');
	if (chests > 0)
		assert.ok(
			ledger.inv!.bag.some((slot) => slot && 'id' in slot && slot.id === GAMBLE.jackpotChestItem),
			'the chest is in the bag',
		);
	const facts = { stats: { ...emptyStats(), gamble: g }, castleLevel: 1, rebirths: 0, buildings: 0 } as Parameters<typeof conditionProgress>[1];
	const rolls = ACHIEVEMENTS.find((a) => a.id === 'gamble_rolls_100')!;
	assert.equal(conditionProgress(rolls.when, facts).cur, 1500);
	const busts = ACHIEVEMENTS.find((a) => a.id === 'gamble_bust_10')!;
	assert.equal(conditionProgress(busts.when, facts).cur, g.tally?.bust ?? 0);
});

test('every gambling deed waits for a number the server keeps', () => {
	const ids = ACHIEVEMENTS.filter((a) => a.when.kind === 'gamble').map((a) => a.id);
	for (const id of ['gamble_rolls_10', 'gamble_bust_10', 'gamble_triple_1', 'gamble_resource_5', 'gamble_chest_1', 'gamble_jackpot_3'])
		assert.ok(ids.includes(id), id);
});
