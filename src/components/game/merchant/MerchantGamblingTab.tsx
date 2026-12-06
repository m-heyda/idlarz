import React, { useEffect, useState } from 'react';
import { Button, Inset, SectionLabel } from '../../../../packages/design-system/src/components/primitives';
import { compact } from '../../../../packages/design-system/src/logic';
import { GAMBLE, type ReelSymbol } from '@/config/gamble';
import { pixelIconSrc } from '@/config/pixelIcons';
import { gambleOdds, gambleStakeOf } from '@/lib/gamble';
import { lookAtTable, REEL_STOP_MS, rollTable, useGambleStore } from '@/lib/gambleClient';
import { newClaimId } from '@/lib/offlineClient';
import { requestGems } from '@/lib/rewardsClient';
import { useGameStore } from '@/stores/gameStore';
import { formatCompact, formatTime } from '@/utils/formatters';

/** Opening the Gambling tab is a secret deed (IDL-305, `gambling_empty`, from when the tab was still empty): the server is told once per page load, and it decides whether that counts. */
let gamblingSeen = false;

/** The picture of a reel symbol: the resource icons, gold, and the Royal chest. */
const SYMBOL_ICON: Record<ReelSymbol, Parameters<typeof pixelIconSrc>[0]> = {
	wood: 'wood',
	stone: 'stone',
	coal: 'coal',
	food: 'food',
	gold: 'gold',
	chest: 'chest_royal',
};
const IDLE_REELS: ReelSymbol[] = ['gold', 'chest', 'gold'];

const mini = (syms: ReelSymbol[]) =>
	syms.map((sym, i) => (
		// eslint-disable-next-line @next/next/no-img-element
		<img key={i} src={pixelIconSrc(SYMBOL_ICON[sym])} alt='' />
	));
/** How each face looks on the reels (the odds table) and what it pays. */
const REEL_HINT: Record<string, React.ReactNode> = {
	bust: <span className='ds-dim'>all different</span>,
	scraps: <span className='ds-dim'>a pair</span>,
	double: mini(['wood', 'wood', 'wood']),
	triple: mini(['gold', 'gold', 'gold']),
	jackpot: mini(['chest', 'chest', 'chest']),
};
const PAYS: Record<string, string> = {
	bust: 'nothing',
	scraps: '0.5x stake',
	double: '2x stake, in gold or the resource',
	triple: '3x stake',
	jackpot: '10x stake + Royal chest at max bet',
};

/** A clock that ticks every 100 ms while `on`, so the reels can stop one by one. */
const useClock = (on: boolean): number => {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!on) return;
		const timer = setInterval(() => setNow(Date.now()), 100);
		return () => clearInterval(timer);
	}, [on]);
	return now;
};

/** One reel of the slot machine: a blurred strip of every symbol while it spins, then the symbol it lands on with a bounce. */
const Reel: React.FC<{ spinning: boolean; symbol: ReelSymbol; landKey: number; win: boolean }> = ({ spinning, symbol, landKey, win }) => (
	<div className='ds-bandit-reel' data-win={win ? 'true' : undefined}>
		{spinning ? (
			<div className='ds-bandit-strip'>
				{[...GAMBLE.reelSymbols, ...GAMBLE.reelSymbols].map((sym, i) => (
					// eslint-disable-next-line @next/next/no-img-element
					<img key={i} src={pixelIconSrc(SYMBOL_ICON[sym])} alt='' />
				))}
			</div>
		) : (
			// eslint-disable-next-line @next/next/no-img-element
			<img key={landKey} className='ds-bandit-land' src={pixelIconSrc(SYMBOL_ICON[symbol])} alt={symbol} title={symbol} />
		)}
	</div>
);

const pct = (n: number) => `${(n * 100).toFixed(n < 0.01 ? 2 : 1)}%`;

/** Seconds until the next roll, in server time (0: now), ticking once a second while it counts down. */
const useWait = (nextAt: number | undefined, offsetSec: number): number => {
	const [nowMs, setNowMs] = useState(() => Date.now());
	const wait = nextAt === undefined ? 0 : Math.max(0, Math.ceil(nextAt - (nowMs / 1000 + offsetSec)));
	useEffect(() => {
		if (wait <= 0) return;
		const timer = setInterval(() => setNowMs(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [wait]);
	return wait;
};

/**
 * The Gambling tab (IDL-205): the merchant's slot machine (a one-armed bandit), gold stakes only. The reels show resources, gold and the Royal chest; pull the lever (or the button) and they spin and stop one by one on what the server drew. Pick a stake (1, 5 or 10 % of your gold, capped at an hour of gold income), roll, and the server draws the face: Bust, Scraps, Double, Triple or the Jackpot.
 * The odds with your luck and the table's average return are shown in full; one roll every 10 minutes, a few dozen a day. The result is told with a notice. Opening the tab still reports the visit for the "Just looking" deed.
 */
export const MerchantGamblingTab: React.FC = () => {
	const gold = useGameStore((state) => state.resources.gold);
	const { status, offsetSec, rolling, lastOutcome, lastPayout, lastStake, reels, prize, pulledAt } = useGambleStore();
	const [pulling, setPulling] = useState(false);
	const now = useClock(rolling);
	const spinningAt = (i: number) => rolling && (reels === null || now < pulledAt + REEL_STOP_MS[i]);
	const landed = !rolling && reels !== null;
	const [choice, setChoice] = useState<number>(GAMBLE.stakePcts[0]);
	const wait = useWait(status?.nextAt, offsetSec);

	useEffect(() => {
		void lookAtTable();
		if (gamblingSeen) return;
		gamblingSeen = true;
		void requestGems(newClaimId(), { action: 'visit', id: 'gambling_empty' }).then((reply) => {
			if (reply.status !== 'ok') gamblingSeen = false;
		});
	}, []);

	const cap = status?.cap ?? GAMBLE.stakeCapFloor;
	const stake = gambleStakeOf(gold, choice, cap);
	const odds = gambleOdds(status?.luck ?? 0);
	const outOfRolls = status !== null && status.rollsLeft <= 0;
	const canRoll = status !== null && !rolling && wait === 0 && !outOfRolls && stake > 0 && gold >= stake;
	const face = lastOutcome && !rolling ? GAMBLE.outcomes.find((o) => o.id === lastOutcome) : null;
	const win = landed && lastPayout > lastStake;
	const pull = () => {
		if (!canRoll) return;
		setPulling(true);
		setTimeout(() => setPulling(false), 450);
		void rollTable(stake);
	};
	const prizeText = !prize
		? ''
		: prize.resource
			? `${formatCompact(prize.resource.qty)} ${prize.resource.key}`
			: `${formatCompact(prize.gold)} gold${prize.chest ? ' + a Royal chest' : ''}`;

	const rollLabel = rolling
		? 'Spinning...'
		: status === null
			? 'The table is closed'
			: outOfRolls && wait > 0
				? `No rolls left today (${formatTime(wait)})`
				: wait > 0
					? `Next roll in ${formatTime(wait)}`
					: stake === 0
						? `Need ${GAMBLE.minStake} gold to play`
						: `Pull for ${formatCompact(stake)} gold`;

	return (
		<div className='ds-gamble'>
			<div className='ds-gamble-table'>
				<SectionLabel>The slot machine</SectionLabel>
				<div className='ds-bandit' data-state={rolling ? 'spin' : (face?.id ?? 'idle')}>
					<div className='ds-bandit-lights' aria-hidden />
					<div className='ds-bandit-body'>
						<div className='ds-bandit-title'>Lucky Merchant</div>
						<div className='ds-bandit-window'>
							{[0, 1, 2].map((i) => (
								<Reel key={i} spinning={spinningAt(i)} symbol={(reels ?? IDLE_REELS)[i]} landKey={pulledAt} win={win} />
							))}
							<div className='ds-bandit-payline' aria-hidden />
						</div>
						<div className='ds-gamble-result' data-outcome={face?.id ?? 'none'}>
							{rolling ? 'Spinning...' : face ? (face.id === 'jackpot' ? 'JACKPOT!' : face.label) : 'Place your stake'}
						</div>
						<div className='ds-dim' style={{ fontSize: 12, minHeight: 16 }}>
							{face && !rolling
								? lastPayout > 0
									? `Staked ${formatCompact(lastStake)}, won ${prizeText}`
									: `Staked ${formatCompact(lastStake)}, the merchant keeps it`
								: 'Gold only. The stake leaves your purse when you pull.'}
						</div>
					</div>
					<button
						type='button'
						className='ds-bandit-lever'
						data-pulled={pulling ? 'true' : undefined}
						disabled={!canRoll}
						onClick={pull}
						aria-label={rollLabel}
						title={rollLabel}
					>
						<span className='ds-bandit-stick' />
						<span className='ds-bandit-knob' />
					</button>
				</div>
				<div className='ds-gamble-stakes' role='group' aria-label='Stake'>
					{GAMBLE.stakePcts.map((p) => {
						const amount = gambleStakeOf(gold, p, cap);
						return (
							<Button key={p} tone={choice === p ? 'gold' : 'stone'} aria-pressed={choice === p} onClick={() => setChoice(p)}>
								{p}% · {amount > 0 ? compact(amount) : '-'}
							</Button>
						);
					})}
				</div>
				<Button tone={canRoll ? 'gold' : 'dark'} disabled={!canRoll} onClick={pull} className='ds-gamble-roll'>
					{rollLabel}
				</Button>
				<div className='ds-dim' style={{ fontSize: 12 }}>
					Largest stake {compact(cap)} gold (an hour of your gold income). One roll every {GAMBLE.cooldownSec / 60} minutes
					{status ? `, ${status.rollsLeft} of ${GAMBLE.dailyRolls} rolls left today.` : '.'}
				</div>
			</div>
			<div className='ds-gamble-odds'>
				<SectionLabel>The odds</SectionLabel>
				<Inset>
					<table className='ds-gamble-oddtable'>
						<thead>
							<tr>
								<th>Reels</th>
								<th>Face</th>
								<th>Pays</th>
								<th>Chance</th>
							</tr>
						</thead>
						<tbody>
							{odds.map((o) => (
								<tr key={o.id} data-outcome={o.id}>
									<td className='ds-gamble-mini'>{REEL_HINT[o.id]}</td>
									<td>{o.label}</td>
									<td>{PAYS[o.id]}</td>
									<td>{pct(o.chance)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</Inset>
				<div className='ds-dim' style={{ fontSize: 12 }}>
					Three of a resource pays twice the stake in that resource (at the merchant&apos;s buy price). The Royal chest comes with a Jackpot when the stake is
					at least half the largest stake. Your luck ({Math.floor(status?.luck ?? 0)}) moves a little chance from Bust to Double, never more than{' '}
					{pct(GAMBLE.luckShiftCap)}. On average the table pays back {Math.round((status?.ev ?? odds.reduce((s, o) => s + o.chance * o.mult, 0)) * 100)}% of
					what is staked: the house always wins in the end.
				</div>
				{status && status.rolls > 0 ? (
					<div className='ds-dim' style={{ fontSize: 12 }}>
						{status.rolls} {status.rolls === 1 ? 'roll' : 'rolls'} so far: staked {formatCompact(status.staked)}, paid back {formatCompact(status.paid)}
						{status.jackpots > 0 ? `, ${status.jackpots} jackpot${status.jackpots > 1 ? 's' : ''}` : ''}.
					</div>
				) : null}
			</div>
		</div>
	);
};
