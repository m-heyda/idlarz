import { useEffect } from 'react';
import { petById } from '@/catalog/pets';
import { CASTLE_X, CASTLE_Y } from '@/config/castle';
import {
	PET_CHEST_MS,
	PET_CLAIM_MS,
	PET_HIT_MS,
	PET_SELL_MS,
	PET_WORK_SPEECH_MS,
	WORK_SPEECH,
	dueCount,
	isRoaming,
	nearestSpot,
	shouldWork,
	stepToward,
	type Spot,
} from '@/lib/petAutomation';
import { pickPetPhrase } from '@/lib/pets';
import { hitRockAt } from '@/lib/rockClient';
import { useAchievementStore } from '@/stores/achievementStore';
import { useGameStore } from '@/stores/gameStore';
import { usePetStore } from '@/stores/petStore';
import { usePetWorkStore } from '@/stores/petWorkStore';
import { useRockStore } from '@/stores/rockStore';
import { ownedRowMajor } from '@/utils/world';

const TICK_MS = 100;
const HOME: Spot = { x: CASTLE_X, y: CASTLE_Y };

/**
 * The helper pet at work (renders nothing). While the chosen pet has a chore, the player's "Pet helps" switch is on, this tab runs the game and is in front, a 100 ms loop does the chore through the same calls a player's click makes (`hitRockAt`,
 * `collectChest`, `sellJunk`, the deeds' Claim all), so the server judges everything again: the Dachshund hits the nearest rock 5 times a second, the Cat opens the nearest chest every 1.5 s, the Hamster sells the junk every 5 minutes, the Rabbit claims ready deeds every minute.
 * The two that roam (Dachshund, Cat) run across the map (`usePetWorkStore`, drawn by `PetLayer`); with no rock or chest left they run home.
 *
 * @category Progression/Pets
 * @order 5
 */
const PetAutomation: React.FC<{ running: boolean }> = ({ running }) => {
	const active = usePetStore((state) => state.active);
	const helps = usePetStore((state) => state.helps);
	const automation = active ? petById(active)?.automation : undefined;

	useEffect(() => {
		const work = usePetWorkStore.getState();
		const goHome = () => work.set({ away: false, moving: false, said: null });
		if (!automation || !helps || !running) {
			goHome();
			return;
		}
		let pos: Spot = { ...HOME };
		let target: Spot | null = null;
		let last = performance.now();
		let lastHit = 0;
		let lastAct = 0;
		let lastSpoke = 0;
		let lastPick = 0;
		let phrase = -1;

		const speak = (now: number) => {
			if (now - lastSpoke < PET_WORK_SPEECH_MS) return;
			const lines = WORK_SPEECH[automation];
			phrase = pickPetPhrase(lines, phrase, Math.random);
			if (phrase < 0) return;
			lastSpoke = now;
			work.set({ said: lines[phrase] });
			setTimeout(() => work.set({ said: null }), 4000);
		};

		const pickTarget = (now: number): Spot | null => {
			if (now - lastPick < 1000) return null;
			lastPick = now;
			if (automation === 'mineRocks') {
				const rocks = Object.values(useRockStore.getState().rocks).filter((r) => !r.breaking);
				return nearestSpot(pos, rocks);
			}
			const world = useGameStore.getState().tiles;
			if (world.stats.chests === 0) return null;
			const chests: Spot[] = [];
			for (const { x, y, tile } of ownedRowMajor(world)) if (tile.hasChest) chests.push({ x, y });
			return nearestSpot(pos, chests);
		};

		const tick = () => {
			const now = performance.now();
			const dt = Math.min(now - last, 500);
			last = now;
			if (!shouldWork({ automation, helps, gameRunning: running, visible: document.visibilityState === 'visible' })) {
				goHome();
				return;
			}
			if (!isRoaming(automation)) {
				// the Hamster and the Rabbit work from the castle
				if (automation === 'sellJunk' && dueCount(lastAct, now, PET_SELL_MS) > 0) {
					lastAct = now;
					if (useGameStore.getState().sellJunk().count > 0) speak(now);
				}
				if (automation === 'claimDeeds' && dueCount(lastAct, now, PET_CLAIM_MS) > 0) {
					lastAct = now;
					if (useAchievementStore.getState().claimable > 0) {
						void useAchievementStore.getState().claimAll();
						speak(now);
					}
				}
				return;
			}
			if (target && automation === 'mineRocks' && !useRockStore.getState().rocks[`${target.x},${target.y}`]) target = null;
			target = target ?? pickTarget(now);
			if (!target) {
				// nothing to do: run home
				const home = stepToward(pos, HOME, dt);
				pos = home.pos;
				work.set({ away: !home.arrived, x: pos.x, y: pos.y, moving: !home.arrived });
				return;
			}
			const move = stepToward(pos, target, dt);
			pos = move.pos;
			work.set({ away: true, x: pos.x, y: pos.y, moving: !move.arrived, ...(move.facing ? { facing: move.facing } : {}) });
			if (!move.arrived) return;
			const here: Spot = target;
			if (automation === 'mineRocks' && dueCount(lastHit, now, PET_HIT_MS) > 0) {
				lastHit = now;
				if (!hitRockAt(here.x, here.y)) target = null;
				else speak(now);
			}
			if (automation === 'openChests' && dueCount(lastAct, now, PET_CHEST_MS) > 0) {
				lastAct = now;
				if (useGameStore.getState().collectChest(here.x, here.y)) speak(now);
				target = null;
				lastPick = 0;
			}
		};

		const timer = setInterval(tick, TICK_MS);
		return () => {
			clearInterval(timer);
			goHome();
		};
	}, [automation, helps, running]);

	return null;
};

export default PetAutomation;
