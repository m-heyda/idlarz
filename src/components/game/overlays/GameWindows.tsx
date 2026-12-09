import React, { useEffect, useRef } from 'react';
import { useGameStore } from '@/stores/gameStore';
import { useWindowStore } from '@/stores/windowStore';
import audioManager from '@/utils/audioManager';
import '@idlarz/design-system';
import GameWindow from '../GameWindow';
import CastleUpgradeDialog from '../CastleUpgradeDialog';
import HeroWindow from '../hero/HeroWindow';
import MerchantWindow from '../merchant/MerchantWindow';
import FarmOverlay from './FarmOverlay';
import DeedsWindow from '../DeedsWindow';
import BestiaryWindow from '../BestiaryWindow';
import BossWindow from '../BossWindow';
import RankingsWindow from '../RankingsWindow';
import KingdomWindow from '../KingdomWindow';
import ChangelogWindow from '../ChangelogWindow';
import GlossaryWindow from '../GlossaryWindow';
import WindowErrorBoundary from '../WindowErrorBoundary';

/**
 * Every game window, each open or not on its own: Hero, Merchant, Farm, Bestiary, Boss, Deeds, Rankings, the Kingdom overview, the Changelog, the Glossary and the castle upgrade. They sit side by side,
 * can be dragged and resized from the bottom right corner, and the one you click comes to the front (see GameWindow and the window store; every window is a GameWindow now). A closed window is not mounted, so
 * the farm scene measures its real body and its critters only roam while the Farm is open.
 */
const GameWindows: React.FC = () => {
	const open = useWindowStore((state) => state.order);
	const level = useGameStore((state) => state.level.level);

	// The level-up fanfare belongs to the game, not to one window: it plays whichever windows are open (or none)
	const prevLevel = useRef(level);
	useEffect(() => {
		if (level > prevLevel.current) audioManager.playSound('fanfare');
		prevLevel.current = level;
	}, [level]);

	return (
		<>
			{open.includes('equipment') && (
				<WindowErrorBoundary name='Hero'>
					<HeroWindow />
				</WindowErrorBoundary>
			)}
			{open.includes('merchant') && (
				<WindowErrorBoundary name='Merchant'>
					<MerchantWindow />
				</WindowErrorBoundary>
			)}
			{open.includes('farm') && (
				<WindowErrorBoundary name='Farm'>
					<GameWindow id='farm' title='Farm' width={1120} height={760} flush>
						<FarmOverlay />
					</GameWindow>
				</WindowErrorBoundary>
			)}
			{open.includes('achievements') && (
				<WindowErrorBoundary name='Deeds'>
					<DeedsWindow />
				</WindowErrorBoundary>
			)}
			{open.includes('bestiary') && (
				<WindowErrorBoundary name='Bestiary'>
					<BestiaryWindow />
				</WindowErrorBoundary>
			)}
			{open.includes('boss') && (
				<WindowErrorBoundary name='Boss'>
					<BossWindow />
				</WindowErrorBoundary>
			)}
			{open.includes('rankings') && (
				<WindowErrorBoundary name='Rankings'>
					<RankingsWindow />
				</WindowErrorBoundary>
			)}
			{open.includes('kingdom') && (
				<WindowErrorBoundary name='Kingdom overview'>
					<KingdomWindow />
				</WindowErrorBoundary>
			)}
			{open.includes('changelog') && (
				<WindowErrorBoundary name='Changelog'>
					<ChangelogWindow />
				</WindowErrorBoundary>
			)}
			{open.includes('glossary') && (
				<WindowErrorBoundary name='Glossary'>
					<GlossaryWindow />
				</WindowErrorBoundary>
			)}
			{open.includes('castle') && <CastleUpgradeDialog />}
		</>
	);
};

export default GameWindows;
