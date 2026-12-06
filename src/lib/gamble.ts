import { GAMBLE, type DoubleSymbol, type GambleOutcome, type ReelSymbol } from '@/config/gamble';
import { MERCHANT_BUY_MULTIPLIER, MERCHANT_RESOURCE_PRICES } from '@/config/merchant';
import type { Rng } from '@/lib/rng';

// The Merchant's Gambling table (IDL-205), the pure rules both sides read: the odds with luck, the expected value, the stake cap and the clocks. Nothing here rolls with a secret: the server draws the roll
// (`src/lib/offline/gamble.ts`, a sealed random source) and the browser only shows these numbers.

export type GambleOutcomeId = GambleOutcome['id'];

const finite = (value: number): number => (Number.isFinite(value) && value > 0 ? value : 0);

/**
 * How far luck moves the wheel: chance taken from Bust and given to Double. A saturating curve with a hard ceiling, `GAMBLE.luckShiftCap`, reached only in the limit.
 *
 * @category Economy/Gambling
 * @order 2
 * @formula
 * shift = luckShiftCap x luck / (luck + luckHalf)        (luck <= 0: no shift)
 */
export const gambleLuckShift = (luck: number): number => {
	const l = finite(luck);
	return l === 0 ? 0 : (GAMBLE.luckShiftCap * l) / (l + GAMBLE.luckHalf);
};

/**
 * The wheel for a player with this much luck: `GAMBLE.outcomes` with {@link gambleLuckShift} moved from Bust to Double. The chances still add up to 1.
 *
 * @category Economy/Gambling
 * @order 3
 */
export const gambleOdds = (luck: number): GambleOutcome[] => {
	const shift = gambleLuckShift(luck);
	return GAMBLE.outcomes.map((o) => ({ ...o, chance: o.id === 'bust' ? o.chance - shift : o.id === 'double' ? o.chance + shift : o.chance }));
};

/**
 * The expected return of one gold staked: the sum of chance x multiplier over the wheel. 0.95 with no luck, at most 0.95 + 2 x `luckShiftCap` (0.98) with any luck, so the table always keeps a share of what is staked: a gold sink, never a farm.
 * `npm run gamble-sim` prints it per luck (docs/generated/gamble-sim.md) and tests/economy/gamble.test.ts holds it under 1.
 *
 * @category Economy/Gambling
 * @order 4
 * @formula
 * EV(luck) = sum over outcomes of chance(luck) x mult    (the rounding down of each payout only lowers it)
 */
export const gambleExpectedValue = (luck: number): number => gambleOdds(luck).reduce((sum, o) => sum + o.chance * o.mult, 0);

/**
 * Picks the face of the wheel a draw in [0, 1) lands on (in the order of `GAMBLE.outcomes`). The server passes its sealed random source; tests and the sim pass a seeded one.
 *
 * @category Economy/Gambling
 * @order 5
 */
export const pickGambleOutcome = (luck: number, rng: Rng): GambleOutcome => {
	const odds = gambleOdds(luck);
	let r = rng();
	for (const o of odds) {
		if (r < o.chance) return o;
		r -= o.chance;
	}
	return odds[0];
};

/** What a landed face pays for a stake: floor(stake x mult), so a payout is always whole gold. */
export const gamblePayout = (stake: number, outcome: GambleOutcome): number => Math.floor(stake * outcome.mult);

/**
 * The largest stake the table takes from a player: `GAMBLE.stakeCapHours` of their gold income (gold per second of the last accepted save), never below `GAMBLE.stakeCapFloor`.
 *
 * @category Economy/Gambling
 * @order 6
 * @formula
 * cap = floor(max(stakeCapFloor, goldPerSec x 3600 x stakeCapHours))
 */
export const gambleStakeCap = (goldPerSec: number): number => Math.floor(Math.max(GAMBLE.stakeCapFloor, finite(goldPerSec) * 3600 * GAMBLE.stakeCapHours));

/**
 * The stake for a choice of `pct` % of the gold held: floor(gold x pct / 100), capped at {@link gambleStakeCap}. 0 when it falls under `GAMBLE.minStake` (the button is off).
 *
 * @category Economy/Gambling
 * @order 7
 */
export const gambleStakeOf = (gold: number, pct: number, cap: number): number => {
	const stake = Math.min(Math.floor((finite(gold) * finite(pct)) / 100), Math.floor(finite(cap)));
	return stake >= GAMBLE.minStake ? stake : 0;
};

/** The server day (UTC) a time in server seconds falls on: the daily cap counts rolls per day. */
export const gambleDayOf = (nowSec: number): number => Math.floor(nowSec / 86_400);

/** What the table remembers of a player between rolls (the ledger's `stats.gamble`): server seconds and counts. */
export interface GambleClock {
	/** Server time (s) of the last roll (0: never) */
	lastAt: number;
	/** The server day `today` counts */
	day: number;
	/** Rolls on that day */
	today: number;
}

/**
 * When the next roll is allowed, in server seconds: the end of the cooldown (`GAMBLE.cooldownSec` after the last roll), or the start of the next UTC day once `GAMBLE.dailyRolls` are used. Equal to or below `nowSec`: a roll is allowed now.
 *
 * @category Economy/Gambling
 * @order 8
 */
export const gambleNextAt = (clock: GambleClock, nowSec: number): number => {
	const cooled = clock.lastAt > 0 ? clock.lastAt + GAMBLE.cooldownSec : 0;
	const usedUp = clock.day === gambleDayOf(nowSec) && clock.today >= GAMBLE.dailyRolls;
	return usedUp ? Math.max(cooled, (gambleDayOf(nowSec) + 1) * 86_400) : cooled;
};

/** Rolls left today (the daily cap less what was rolled on this server day). */
export const gambleRollsLeft = (clock: GambleClock, nowSec: number): number =>
	Math.max(0, GAMBLE.dailyRolls - (clock.day === gambleDayOf(nowSec) ? clock.today : 0));

const pickWeighted = <K extends string>(weights: Readonly<Record<K, number>>, rng: Rng): K => {
	const keys = Object.keys(weights) as K[];
	let r = rng() * keys.reduce((sum, k) => sum + weights[k], 0);
	for (const k of keys) if ((r -= weights[k]) < 0) return k;
	return keys[keys.length - 1];
};

const pickOne = <T>(list: readonly T[], rng: Rng): T => list[Math.min(list.length - 1, Math.floor(rng() * list.length))];

/**
 * The three reels of the slot machine for a face the wheel already landed on (they show the result, they never decide it), drawn from the same sealed source after the face: Bust = three different symbols, Scraps = a pair and one other
 * (in a random place), Double = three of a kind of `GAMBLE.doubleSymbols` (by weight), Triple = three gold, Jackpot = three chests.
 *
 * @category Economy/Gambling
 * @order 12
 */
export const drawReels = (outcome: GambleOutcomeId, rng: Rng): [ReelSymbol, ReelSymbol, ReelSymbol] => {
	const all = GAMBLE.reelSymbols;
	if (outcome === 'jackpot') return ['chest', 'chest', 'chest'];
	if (outcome === 'triple') return ['gold', 'gold', 'gold'];
	if (outcome === 'double') {
		const sym = pickWeighted(GAMBLE.doubleSymbols, rng);
		return [sym, sym, sym];
	}
	if (outcome === 'scraps') {
		const pair = pickOne(all, rng);
		const odd = pickOne(
			all.filter((x) => x !== pair),
			rng,
		);
		const at = Math.min(2, Math.floor(rng() * 3));
		const reels: [ReelSymbol, ReelSymbol, ReelSymbol] = [pair, pair, pair];
		reels[at] = odd;
		return reels;
	}
	const a = pickOne(all, rng);
	const b = pickOne(
		all.filter((x) => x !== a),
		rng,
	);
	const c = pickOne(
		all.filter((x) => x !== a && x !== b),
		rng,
	);
	return [a, b, c];
};

/** What a payout in gold is worth in a resource: whole units at the merchant's buy price (`MERCHANT_BUY_MULTIPLIER` x its sell price), rounded down, so a resource prize is never worth more gold than the payout it stands for. */
export const resourcePrizeUnits = (payoutGold: number, resource: Exclude<DoubleSymbol, 'gold'>): number =>
	Math.floor(finite(payoutGold) / (MERCHANT_RESOURCE_PRICES[resource] * MERCHANT_BUY_MULTIPLIER));

/** What a roll pays out: gold, or units of one resource (three of a resource on a Double), and the Royal chest of a max-bet Jackpot. */
export interface GamblePrize {
	gold: number;
	resource?: { key: Exclude<DoubleSymbol, 'gold'>; qty: number };
	chest?: string;
}

/**
 * The prize of a roll: the payout (floor(stake x mult)) in gold, except a Double on three of a resource, which pays the same worth in that resource ({@link resourcePrizeUnits}); a Jackpot with a stake of at least
 * `GAMBLE.jackpotChestMinShare` of the cap adds a Royal chest (`GAMBLE.jackpotChestItem`) to the bag. No prize is ever gems.
 *
 * @category Economy/Gambling
 * @order 13
 * @formula
 * gold      = floor(stake x mult)                                  (Bust 0, Scraps 0.5, Double 2, Triple 3, Jackpot 10)
 * resource  = floor(gold / (sell price x 2))  units, on three of a resource
 * chest     = Royal chest, on a Jackpot with stake >= 0.5 x cap
 */
export const gamblePrize = (stake: number, outcome: GambleOutcome, reels: readonly ReelSymbol[], cap: number): GamblePrize => {
	const gold = gamblePayout(stake, outcome);
	const sym = reels[0];
	if (outcome.id === 'double' && sym !== 'gold' && sym !== 'chest' && reels.every((r) => r === sym)) {
		const qty = resourcePrizeUnits(gold, sym);
		if (qty > 0) return { gold: 0, resource: { key: sym, qty } };
	}
	const chest = outcome.id === 'jackpot' && stake >= GAMBLE.jackpotChestMinShare * cap ? { chest: GAMBLE.jackpotChestItem } : {};
	return { gold, ...chest };
};
