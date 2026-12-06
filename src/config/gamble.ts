// The Merchant's Gambling tab (IDL-205): the numbers. Pure data; the rules that use them are in `src/lib/gamble.ts` (odds, stake cap, expected value) and `src/lib/offline/gamble.ts` (the server's roll and record).
// Gold only: gems are never a stake or a payout. The table pays back less than it takes on average (`expectedValue` < 1 for every luck), so gambling is a gold sink that never pays to farm.

/** One face of the wheel: what the stake is multiplied by when it lands, and its base chance (the chances add up to 1). Append only: `id` is shown in the result and kept in the ledger's last roll. */
export interface GambleOutcome {
	id: 'bust' | 'scraps' | 'double' | 'triple' | 'jackpot';
	label: string;
	/** Paid = floor(stake x mult); 0 loses the stake */
	mult: number;
	chance: number;
}

export const GAMBLE = {
	/** The stakes the player picks from, in % of the gold they hold */
	stakePcts: [1, 5, 10] as const,
	/** A stake is capped at this many hours of the player's gold income (the last accepted save's rate), so one roll never risks or wins more than a short stretch of play */
	stakeCapHours: 1,
	/** The cap never goes below this, so a player with little income can still play */
	stakeCapFloor: 1_000,
	/** The smallest stake the table takes */
	minStake: 10,
	/** Server seconds between two rolls */
	cooldownSec: 10 * 60,
	/** Rolls per server day (UTC) */
	dailyRolls: 24,
	/**
	 * The wheel. Expected value with no luck: 0.5 x 0.15 + 2 x 0.30 + 3 x 0.075 + 10 x 0.005 = 0.95.
	 */
	outcomes: [
		{ id: 'bust', label: 'Bust', mult: 0, chance: 0.47 },
		{ id: 'scraps', label: 'Scraps', mult: 0.5, chance: 0.15 },
		{ id: 'double', label: 'Double', mult: 2, chance: 0.3 },
		{ id: 'triple', label: 'Triple', mult: 3, chance: 0.075 },
		{ id: 'jackpot', label: 'Jackpot', mult: 10, chance: 0.005 },
	] as const satisfies readonly GambleOutcome[],
	/**
	 * Luck moves chance from Bust to Double, on a curve that never passes `luckShiftCap`: shift = cap x luck / (luck + luckHalf). With the cap at 0.015 the best possible table pays 0.95 + 2 x 0.015 = 0.98, still under 1.
	 */
	luckShiftCap: 0.015,
	/** The luck at which half of the cap is reached */
	luckHalf: 100,
	/**
	 * The slot machine's reels (one-armed bandit). The wheel above decides what a roll pays; the reels only show it, drawn by the server from the same sealed roll:
	 * Bust = three different symbols, Scraps = a pair, Double = three of a kind of `doubleSymbols` (a resource pays in that resource), Triple = three gold, Jackpot = three chests.
	 */
	reelSymbols: ['wood', 'stone', 'coal', 'food', 'gold', 'chest'] as const,
	/** What three of a kind on a Double is, by weight: gold pays gold, a resource pays its worth in that resource */
	doubleSymbols: { gold: 40, wood: 15, stone: 15, coal: 15, food: 15 } as const,
	/**
	 * The Jackpot's Royal chest (a bag item, opened like a boss chest) comes only with a stake of at least this share of the stake cap ("max bet"). A chest pays minutes of income (`MONSTER_CHEST`), so with a tiny stake it would be
	 * worth far more than the stake: the gate keeps its share of the expected return under `jackpotChestEvMax` (tests/economy/gamble.test.ts).
	 */
	jackpotChestMinShare: 0.5,
	jackpotChestItem: 'chest_royal',
	jackpotChestEvMax: 0.005,
} as const;

export type ReelSymbol = (typeof GAMBLE.reelSymbols)[number];
export type DoubleSymbol = keyof typeof GAMBLE.doubleSymbols;
