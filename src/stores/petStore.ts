import { create } from 'zustand';
import { readStringPref, writeStringPref } from '@/lib/uiPrefs';
import { newClaimId } from '@/lib/offlineClient';
import type { PetsReply } from '@/lib/offline/pets';
import { requestPets } from '@/lib/rewardsClient';

// The browser's side of the pets (`POST /api/pets`): which pets the account owns and the welcome letter still to be shown. The server decides both; the browser draws what the last answer said.

interface PetStoreState {
	/** The pets the account owns (ids of the catalog); empty until the server answered */
	owned: string[];
	/** The pet that walks the map and does its chore (null when the account has none) */
	active: string | null;
	/** The player's Pet helps switch: a helper pet does its chore only while it is on (kept in this browser) */
	helps: boolean;
	setHelps: (on: boolean) => void;
	/** The welcome letter the server still holds (no window shows it any more; `sync` marks it read), or null */
	letter: PetsReply['letter'];
	/** Asks the server (once per start of the game): this is also where the special pet is granted */
	sync: () => Promise<void>;
	/** The player closed the letter: the server records it so it never comes again */
	closeLetter: (petId: string) => Promise<void>;
	/** Chooses the pet that walks (shown at once, the server keeps it and may refuse a pet that is not owned) */
	select: (petId: string) => Promise<void>;
	reset: () => void;
}

export const usePetStore = create<PetStoreState>((set, get) => ({
	owned: [],
	active: null,
	helps: readStringPref('petHelps') !== '0',
	setHelps: (on) => {
		writeStringPref('petHelps', on ? '1' : '0');
		set({ helps: on });
	},
	letter: null,
	sync: async () => {
		const reply = await requestPets(newClaimId(), { action: 'sync' });
		if (reply.status !== 'ok') return;
		set({ owned: reply.value.owned, active: reply.value.active, letter: null });
		// the welcome letter has no window any more: it is marked as read at once so the server stops sending it
		if (reply.value.letter) void usePetStore.getState().closeLetter(reply.value.letter.petId);
	},
	closeLetter: async (petId) => {
		// closed in the browser at once; the server keeps the record (a failed request only shows the letter once more at the next start)
		set({ letter: null });
		const reply = await requestPets(newClaimId(), { action: 'ack', id: petId });
		if (reply.status === 'ok') set({ owned: reply.value.owned, active: reply.value.active });
	},
	select: async (petId) => {
		if (!get().owned.includes(petId)) return;
		set({ active: petId });
		const reply = await requestPets(newClaimId(), { action: 'select', id: petId });
		if (reply.status === 'ok') set({ owned: reply.value.owned, active: reply.value.active });
	},
	reset: () => set({ owned: [], active: null, letter: null }),
}));
