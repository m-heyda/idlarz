import type { PetAutomationId } from '@/catalog/pets';

// What a helper pet does while the game is open (0.9.11). Pure: the loop in `components/game/pets/PetAutomation.tsx` asks these functions what to do next and does it through the same requests a click makes, so the server judges every
// hit, chest, sale and claim exactly as if the player had done it. The pet earns nothing the player could not earn by hand, and no new trust is needed: the server's own limits (rock hits per second, one fight at a time) hold for the pet too.

/** The pet hits a rock this often: 5 hits a second, well under the server's 24 clicks a second allowance for a rock. */
export const PET_HIT_MS = 200;
/** A chest is opened this often (the pet walks to the next one in between), so the loot notices stay readable. */
export const PET_CHEST_MS = 1500;
/** The Hamster sells the junk in the bag this often. */
export const PET_SELL_MS = 5 * 60_000;
/** The Rabbit claims the deeds that are ready this often. */
export const PET_CLAIM_MS = 60_000;
/** How fast a pet runs on the map, in tiles a second. */
export const PET_SPEED = 3;
/** A pet is at its work when it is this close (in tiles) to the rock or chest. */
export const PET_REACH = 0.7;
/** A pet says something about its work at most this often. */
export const PET_WORK_SPEECH_MS = 90_000;

export interface Spot {
	x: number;
	y: number;
}

/** The target nearest to `from` (straight-line distance), or null when there is none. */
export const nearestSpot = <T extends Spot>(from: Spot, targets: readonly T[]): T | null => {
	let best: T | null = null;
	let bestD = Infinity;
	for (const t of targets) {
		const d = (t.x - from.x) ** 2 + (t.y - from.y) ** 2;
		if (d < bestD) {
			best = t;
			bestD = d;
		}
	}
	return best;
};

/** One move of a pet toward a spot: `dtMs` of running at `PET_SPEED`, never closer than `PET_REACH` (it stops beside the rock, not on top of it). `arrived` is true once it is within `PET_REACH` of the spot. */
export const stepToward = (from: Spot, to: Spot, dtMs: number): { pos: Spot; arrived: boolean; facing: 'left' | 'right' | null } => {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const dist = Math.hypot(dx, dy);
	if (dist <= PET_REACH) return { pos: from, arrived: true, facing: null };
	const run = Math.min(dist - PET_REACH, (PET_SPEED * dtMs) / 1000);
	const pos = { x: from.x + (dx / dist) * run, y: from.y + (dy / dist) * run };
	return { pos, arrived: dist - run <= PET_REACH + 1e-9, facing: dx < 0 ? 'left' : dx > 0 ? 'right' : null };
};

/** How many times `intervalMs` has passed between `lastMs` and `nowMs` (at most `max`), so a pet that was held up (a hidden tab) does not hit a hundred times at once. */
export const dueCount = (lastMs: number, nowMs: number, intervalMs: number, max = 1): number =>
	Math.max(0, Math.min(max, Math.floor((nowMs - lastMs) / intervalMs)));

export interface WorkContext {
	/** The chosen pet's chore, or undefined (a cosmetic pet, or none) */
	automation: PetAutomationId | undefined;
	/** The player's "Pet helps" switch */
	helps: boolean;
	/** This tab runs the game and the first claim of the session is done */
	gameRunning: boolean;
	/** The tab is in front */
	visible: boolean;
}

/** Whether the pet should be working now. */
export const shouldWork = (c: WorkContext): boolean => c.automation !== undefined && c.helps && c.gameRunning && c.visible;

/** Whether a chore takes the pet away from the castle (it runs to rocks and chests; the Hamster and the Rabbit work from where they stand). */
export const isRoaming = (automation: PetAutomationId): boolean => automation === 'mineRocks' || automation === 'openChests';

/** The phrases a pet may say about its work. */
export const WORK_SPEECH: Record<PetAutomationId, readonly string[]> = {
	mineRocks: ['Found one!', 'Mine, mine, mine!', 'Crunch!', 'Stone for the king!'],
	openChests: ['Got it!', 'Treasure!', 'Another one!', 'Chest open!'],
	sellJunk: ['Bag tidied!', 'Sold the junk!', 'Coins for you!'],
	claimDeeds: ['Deeds claimed!', 'Gems for you!', 'All claimed!'],
};
