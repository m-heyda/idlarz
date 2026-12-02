import { create } from 'zustand';

// Where the helper pet is while it works away from the castle (tile units, may be fractional) and what it just said. Cosmetic: the loop in `PetAutomation` writes it, `PetLayer` draws it and the castle's own pet hides while `away`.

interface PetWorkState {
	/** The pet is out on the map (running to a rock or chest); false = it is at the castle */
	away: boolean;
	x: number;
	y: number;
	facing: 'left' | 'right';
	/** The pet is running (animated) rather than standing */
	moving: boolean;
	said: string | null;
	set: (patch: Partial<Omit<PetWorkState, 'set'>>) => void;
}

export const usePetWorkStore = create<PetWorkState>((set) => ({
	away: false,
	x: 0,
	y: 0,
	facing: 'right',
	moving: false,
	said: null,
	set: (patch) => set(patch),
}));
