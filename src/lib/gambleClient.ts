import { create } from 'zustand';
import { GAMBLE, type ReelSymbol } from '@/config/gamble';
import type { GamblePrize } from '@/lib/gamble';
import { RESOURCE_CAP } from '@/config/economy';
import { notify } from '@/lib/notices';
import { newClaimId } from '@/lib/offlineClient';
import type { GambleReply, GambleStatus } from '@/lib/offline/types';
import { requestGamble } from '@/lib/rewardsClient';
import { signalNeedClaim } from '@/lib/serverSession';
import { useGameStore } from '@/stores/gameStore';
import { formatCompact } from '@/utils/formatters';

// The browser's side of the Gambling table (IDL-205). The server draws every roll and keeps the clocks; the browser only asks. The gold lives here, as for a merchant purchase: the stake leaves the purse when the roll is sent and the
// payout arrives with the answer (the server has recorded both, so the next save is checked against exactly that). Results are told with `notify`.

interface GambleView {
	status: GambleStatus | null;
	/** Server seconds minus browser seconds at the last answer: the countdown is shown in server time */
	offsetSec: number;
	rolling: boolean;
	/** The face the last roll landed on, for the wheel to show (null before the first roll of this page) */
	lastOutcome: GambleReply['outcome'] | null;
	lastPayout: number;
	lastStake: number;
	/** The reels of the last roll (null before the first roll of this page), what it paid, and when the lever was pulled (the reels stop one by one after it) */
	reels: ReelSymbol[] | null;
	prize: GamblePrize | null;
	pulledAt: number;
}

export const useGambleStore = create<GambleView>(() => ({
	status: null,
	offsetSec: 0,
	rolling: false,
	lastOutcome: null,
	lastPayout: 0,
	lastStake: 0,
	reels: null,
	prize: null,
	pulledAt: 0,
}));

/** When each reel stops after the lever is pulled (ms): the result is told once the last one has stopped. */
export const REEL_STOP_MS = [900, 1350, 1800] as const;

const took = (reply: GambleReply) => useGambleStore.setState({ status: reply.status, offsetSec: reply.serverNowSec - Date.now() / 1000 });

const moveGold = (delta: number) =>
	useGameStore.setState((state) => ({ resources: { ...state.resources, gold: Math.min(RESOURCE_CAP, Math.max(0, state.resources.gold + delta)) } }));

const statusOf = (reply: Awaited<ReturnType<typeof requestGamble>>): GambleReply | null => {
	if (reply.status === 'need_claim') signalNeedClaim();
	return reply.status === 'ok' ? reply.value : null;
};

/** Asks where the table stands (the stake cap, the cooldown, the rolls left today). */
export const lookAtTable = async (): Promise<void> => {
	const reply = statusOf(await requestGamble(null));
	if (reply) took(reply);
};

const REFUSED: Record<NonNullable<GambleReply['reason']>, string> = {
	cooldown: 'The merchant is still shuffling the dice.',
	daily: 'No more rolls today. The table opens again tomorrow.',
	stake: 'The merchant will not take that stake.',
	gold: 'You cannot cover that stake.',
};

const TRIES = 3;
const RETRY_MS = 1500;

/**
 * One roll for `stake` gold. The stake leaves the purse at once; a roll the server took pays its payout, a refusal gives the stake back. An answer that never arrived is asked again with the same key (the server answers a repeated key
 * with the roll it already made, never a second one); after a few tries the stake comes back and the player is told.
 */
export const rollTable = async (stake: number): Promise<void> => {
	const view = useGambleStore.getState();
	if (view.rolling || stake < GAMBLE.minStake || useGameStore.getState().resources.gold < stake) return;
	const pulledAt = Date.now();
	useGambleStore.setState({ rolling: true, pulledAt, reels: null, prize: null });
	moveGold(-stake);
	const key = newClaimId();
	let reply: GambleReply | null = null;
	for (let i = 0; i < TRIES && !reply; i++) {
		if (i > 0) await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
		reply = statusOf(await requestGamble(key, stake));
	}
	if (!reply) {
		moveGold(stake);
		useGambleStore.setState({ rolling: false, pulledAt: 0 });
		notify('The table is closed right now. Try again later.', 'error');
		return;
	}
	took(reply);
	if (!reply.ok || reply.outcome === undefined) {
		moveGold(stake);
		useGambleStore.setState({ rolling: false, pulledAt: 0 });
		notify(REFUSED[reply.reason ?? 'stake'], 'error');
		return;
	}
	const payout = reply.payout ?? 0;
	const prize: GamblePrize = reply.prize ?? { gold: payout };
	const reels = reply.reels ?? null;
	// the reels spin on: they stop one by one from the pull, and the prize is paid when the last one has stopped
	useGambleStore.setState({ reels, prize, lastOutcome: reply.outcome, lastPayout: payout, lastStake: stake });
	const wait = Math.max(0, pulledAt + REEL_STOP_MS[REEL_STOP_MS.length - 1] + 150 - Date.now());
	await new Promise((resolve) => setTimeout(resolve, wait));
	if (prize.gold > 0) moveGold(prize.gold);
	if (prize.resource) {
		const { key: res, qty } = prize.resource;
		useGameStore.setState((state) => ({ resources: { ...state.resources, [res]: Math.min(RESOURCE_CAP, state.resources[res] + qty) } }));
	}
	if (reply.inv) useGameStore.getState().applyServerInventory(reply.inv);
	useGambleStore.setState({ rolling: false });
	const label = GAMBLE.outcomes.find((o) => o.id === reply.outcome)?.label ?? reply.outcome;
	if (reply.outcome === 'jackpot') notify(`JACKPOT! ${formatCompact(prize.gold)} gold${prize.chest ? ' and a Royal chest' : ''}`);
	else if (prize.resource) notify(`${label}! You win ${formatCompact(prize.resource.qty)} ${prize.resource.key}`);
	else if (payout > stake) notify(`${label}! You win ${formatCompact(payout)} gold`);
	else if (payout > 0) notify(`${label}: ${formatCompact(payout)} gold back`);
	else notify(`${label}. The merchant keeps ${formatCompact(stake)} gold`);
};
