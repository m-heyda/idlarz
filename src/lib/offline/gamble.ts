import { GAMBLE } from '@/config/gamble';
import type { StoredSave } from '@/lib/cloudSave/pipeline';
import {
	drawReels,
	gambleDayOf,
	gambleExpectedValue,
	gambleNextAt,
	gamblePayout,
	gamblePrize,
	gambleRollsLeft,
	gambleStakeCap,
	pickGambleOutcome,
	type GambleOutcomeId,
	type GamblePrize,
} from '@/lib/gamble';
import type { ReelSymbol } from '@/config/gamble';
import { receiveInto, sellContextOf } from '@/lib/offline/inventory';
import { recordGambleMoment } from '@/lib/offline/curiosity';
import { addTotals, type Ledger } from '@/lib/offline/ledger';
import { sealedRng } from '@/lib/offline/seal';
import { emptyGamble, type GambleRecord } from '@/lib/offline/stats';
import { spendGold } from '@/lib/offline/trade';
import type { GambleStatus } from '@/lib/offline/types';

// SERVER ONLY. The Merchant's Gambling table (IDL-205). Gold only: gems are never a stake or a payout. The roll is drawn here with a sealed random source (HMAC of the loot secret, the player and a lifetime roll counter), so the browser
// cannot predict or repeat it, and the clocks (the cooldown, the daily cap) are server seconds. The gold itself lives in the browser, like a merchant purchase: the stake is recorded as spent (`spendGold`, the same loose plausibility bound)
// and the payout as granted, so the next save is judged against exactly the gold the table moved, the way click gold and sales are. Retries are safe: the route runs in `onlineStep`, which answers a repeated request key with the stored answer.

/** What a roll is sealed with: the secret and the player, which the pure rules never see. */
export interface GambleEnv {
	secret: string;
	userId: string;
}

export type GambleStep =
	| { ok: true; ledger: Ledger; outcome: GambleOutcomeId; stake: number; payout: number; reels: ReelSymbol[]; prize: GamblePrize; status: GambleStatus }
	| { ok: false; ledger: Ledger; reason: 'cooldown' | 'daily' | 'stake' | 'gold'; status: GambleStatus };

/** The deed tally with one more of each tag. */
const tallied = (tally: Record<string, number> | undefined, tags: readonly string[]): Record<string, number> => {
	const out = { ...tally };
	for (const tag of tags) out[tag] = (out[tag] ?? 0) + 1;
	return out;
};

/** The table's record as the ledger holds it (a player who never played has none yet). */
export const gambleOf = (ledger: Ledger): GambleRecord => ledger.stats.gamble ?? emptyGamble();

const luckOf = (stored: StoredSave): number => stored.summary.derived.luck;

/** The stake cap of this player: an hour of the last accepted save's gold income (see `gambleStakeCap`). */
export const stakeCapOf = (stored: StoredSave): number => gambleStakeCap(stored.summary.rates.gold);

/**
 * Where the table stands for the player at `nowSec`: the stake cap, when the next roll is allowed, the rolls left today, the odds' expected value and the lifetime totals.
 *
 * @category Economy/Gambling
 * @order 9
 */
export const gambleStatus = (ledger: Ledger, stored: StoredSave, nowSec: number): GambleStatus => {
	const g = gambleOf(ledger);
	const luck = luckOf(stored);
	return {
		cap: stakeCapOf(stored),
		nextAt: gambleNextAt(g, nowSec),
		rollsLeft: gambleRollsLeft(g, nowSec),
		luck,
		ev: gambleExpectedValue(luck),
		rolls: g.rolls,
		staked: g.staked,
		paid: g.paid,
		jackpots: g.jackpots,
		...(g.last ? { last: g.last } : {}),
	};
};

/**
 * One roll of the Gambling table. Refused, in this order, while the cooldown runs (`cooldown`: `GAMBLE.cooldownSec` since the last roll), once `GAMBLE.dailyRolls` are used on this server day (`daily`), for a stake that is not a
 * whole number from `GAMBLE.minStake` to the stake cap (`stake`, {@link stakeCapOf}), or for a stake the player cannot plausibly hold (`gold`, `spendGold`). A refusal changes nothing.
 * Otherwise the face is drawn with `sealedRng(secret, player, 0, 'gamble', rolls + 1)` and the player's luck (`gambleOdds`), then the slot machine's reels from the same source (`drawReels`, they only show the face). The stake is recorded as
 * spent and the prize (`gamblePrize`: the payout in gold, or its worth in a resource on three of a resource, plus a Royal chest into the bag on a max-bet Jackpot) as granted, the counters move,
 * and the first roll and the first jackpot are recorded for their deeds (`recordGambleMoment`).
 *
 * @category Economy/Gambling
 * @order 10
 * @see gambleOdds, gambleStakeCap, spendGold
 */
export const gambleStep = (ledger: Ledger, stored: StoredSave, env: GambleEnv, nowSec: number, stake: number): GambleStep => {
	const g = gambleOf(ledger);
	const refuse = (reason: 'cooldown' | 'daily' | 'stake' | 'gold'): GambleStep => ({ ok: false, ledger, reason, status: gambleStatus(ledger, stored, nowSec) });
	if (gambleRollsLeft(g, nowSec) <= 0) return refuse('daily');
	if (gambleNextAt(g, nowSec) > nowSec) return refuse('cooldown');
	if (!Number.isInteger(stake) || stake < GAMBLE.minStake || stake > stakeCapOf(stored)) return refuse('stake');
	const spent = spendGold(ledger, stored, nowSec, stake);
	if (!spent) return refuse('gold');
	const rolls = g.rolls + 1;
	const rng = sealedRng(env.secret, env.userId, 0, 'gamble', rolls);
	const outcome = pickGambleOutcome(luckOf(stored), rng);
	const payout = gamblePayout(stake, outcome);
	const reels = drawReels(outcome.id, rng);
	const prize = gamblePrize(stake, outcome, reels, stakeCapOf(stored));
	const day = gambleDayOf(nowSec);
	const next: GambleRecord = {
		rolls,
		lastAt: nowSec,
		day,
		today: (g.day === day ? g.today : 0) + 1,
		staked: g.staked + stake,
		paid: g.paid + payout,
		jackpots: g.jackpots + (outcome.id === 'jackpot' ? 1 : 0),
		tally: tallied(g.tally, [outcome.id, ...(prize.resource ? ['resource'] : []), ...(prize.chest ? ['chest'] : [])]),
		last: { stake, outcome: outcome.id, payout, at: nowSec },
	};
	// the chest goes into the server's bag by the full-bag rule (one that does not fit pays its sell value in gold)
	let inv = spent.inv;
	let chestGold = 0;
	if (prize.chest && inv) {
		const received = receiveInto(inv, [{ kind: 'consumable', id: prize.chest, qty: 1 }], sellContextOf(stored.core));
		inv = received.inv;
		chestGold = received.received.convertedGold + received.received.autoSold.gold;
	}
	const grant: Record<string, number> = {};
	if (prize.gold + chestGold > 0) grant.gold = prize.gold + chestGold;
	if (prize.resource) grant[prize.resource.key] = prize.resource.qty;
	let after: Ledger = {
		...spent,
		inv,
		granted: Object.keys(grant).length > 0 ? addTotals(spent.granted, grant) : spent.granted,
		stats: { ...spent.stats, gamble: next },
	};
	after = recordGambleMoment(after, 'gamble_first');
	if (outcome.id === 'jackpot') after = recordGambleMoment(after, 'gamble_jackpot');
	const paid: GamblePrize = chestGold > 0 ? { ...prize, gold: prize.gold + chestGold } : prize;
	return { ok: true, ledger: after, outcome: outcome.id, stake, payout, reels, prize: paid, status: gambleStatus(after, stored, nowSec) };
};
