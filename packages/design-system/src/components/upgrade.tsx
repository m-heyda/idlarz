import React from 'react';
import { upgradeState } from '../logic';
import { Button, DiamondLevel } from './primitives';

export interface UpgradeTileProps {
	name: string;
	icon?: string;
	level: number;
	maxLevel: number;
	/** Text for the current level ("+9% gold on everything you sell"); undefined shows "nothing yet" */
	now?: string;
	/** Text for the next level; hidden once maxed */
	next?: string;
	cost: number;
	costText: string;
	costIcon?: string;
	/** Draws the cost itself (several resources) in place of `costIcon` and `costText` */
	costNode?: React.ReactNode;
	/** What the player has, in the same unit as `cost`, to pick ready or short */
	have: number;
	/** "Need 148K more" text for the short state */
	shortText?: string;
	buyLabel?: string;
	/** Force the state when the game decides it (a rule beyond gold: a locked prerequisite). Default: derived from level, cost and `have`. */
	state?: 'maxed' | 'ready' | 'short';
	/** Text shown in the foot of a maxed tile; none by default (the purple gems and rim already say it) */
	maxLabel?: string;
	nowLabel?: string;
	nextLabel?: string;
	emptyNow?: string;
	onBuy?: () => void;
}

/** The most levels shown as a row of gems; a longer ladder reads "3 / 20", so the name keeps one line */
const MAX_GEMS = 10;

/**
 * One upgrade (merchant perks, building levels): name with diamond level gems, a Now line and a Next line, then the cost and a Buy button.
 * Three states: ready (gold rim, Buy enabled), short (greyed button saying how much is missing), maxed (purple gems and rim, no cost and no text).
 */
export const UpgradeTile: React.FC<UpgradeTileProps> = ({
	name,
	icon,
	level,
	maxLevel,
	now,
	next,
	cost,
	costText,
	costIcon,
	costNode,
	have,
	shortText,
	buyLabel = 'Upgrade',
	onBuy,
	state: forced,
	maxLabel,
	nowLabel = 'Now',
	nextLabel = 'Next',
	emptyNow = 'nothing yet',
}) => {
	const state = forced ?? upgradeState(level, maxLevel, cost, have);
	return (
		<div className='ds-upgrade' data-state={state}>
			<div className='ds-upgrade-head'>
				{icon ? <img className='ds-upgrade-icon' src={icon} alt='' /> : null}
				<span className='ds-upgrade-name'>{name}</span>
				{maxLevel > MAX_GEMS ? (
					<span className='ds-upgrade-count'>
						{level} / {maxLevel}
					</span>
				) : (
					<DiamondLevel level={level} max={maxLevel} />
				)}
			</div>
			<div className='ds-upgrade-line'>
				<b className='ds-good'>{nowLabel}</b>
				{now ?? emptyNow}
			</div>
			{state !== 'maxed' && next ? (
				<div className='ds-upgrade-line'>
					<b className='ds-gold-text'>{nextLabel}</b>
					{next}
				</div>
			) : null}
			{state === 'maxed' && !maxLabel ? null : (
				<div className='ds-upgrade-foot'>
					{state === 'maxed' ? (
						<span className='ds-cost' style={{ color: 'var(--ds-r-epic)' }}>
							{maxLabel}
						</span>
					) : (
						(costNode ?? (
							<span className='ds-cost'>
								{costIcon ? <img src={costIcon} alt='' /> : null}
								{costText}
							</span>
						))
					)}
					{state === 'ready' ? (
						<Button tone='gold' onClick={onBuy}>
							{buyLabel}
						</Button>
					) : state === 'short' ? (
						<Button tone='dark' disabled>
							{shortText ?? 'Not enough'}
						</Button>
					) : null}
				</div>
			)}
		</div>
	);
};
