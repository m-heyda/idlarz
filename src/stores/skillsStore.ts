import { create } from 'zustand';
import type { SkillsReport, SkillsRequest } from '@/lib/offline/skillsTypes';
import { newClaimId } from '@/lib/offlineClient';
import { notify } from '@/lib/notices';
import { provideSkillsSink, requestSkills } from '@/lib/rewardsClient';
import { signalNeedClaim } from '@/lib/serverSession';

/**
 * The player's skillbook as the server last told it (IDL-420, `SkillsReport`, attached to every online answer): the XP and breakthrough stages per skill, the skills unlocked with a core, the loadout the fight reads and Auto per slot, and the skill cores in the
 * crafting bag. The browser never decides: a change is a request (`change`), the server judges it and the answer carries the new report. Before the first answer `loaded` is false and the slots read as the default, Heal then Stun.
 */
interface SkillsState extends SkillsReport {
	loaded: boolean;
	/** A request is in flight (the tab's buttons wait) */
	busy: boolean;
	/** Sends one request (a loadout, an Auto switch or an unlock); a refusal is shown with `notify`. True when the server did it. */
	change: (request: Exclude<SkillsRequest, { action: 'sync' }>) => Promise<boolean>;
	apply: (report: SkillsReport) => void;
}

export const useSkillsStore = create<SkillsState>((set, get) => ({
	loaded: false,
	busy: false,
	xp: {},
	stage: {},
	unlocked: [],
	slots: ['heal', 'stun', null],
	auto: [true, true, true],
	cores: {},
	change: async (request) => {
		if (get().busy) return false;
		set({ busy: true });
		try {
			const key = newClaimId();
			let reply = await requestSkills(key, request);
			if (reply.status === 'unavailable') reply = await requestSkills(key, request);
			if (reply.status === 'need_claim') {
				signalNeedClaim();
				notify('Collect your time away first.', 'error');
				return false;
			}
			if (reply.status !== 'ok') {
				notify('Could not reach the server. Nothing was changed.', 'error');
				return false;
			}
			if (!reply.value.ok) {
				notify(reply.value.message ?? 'The server did not do that.', 'error');
				return false;
			}
			return true;
		} finally {
			set({ busy: false });
		}
	},
	apply: (report) => set({ loaded: true, ...report }),
}));

provideSkillsSink((report) => useSkillsStore.getState().apply(report));
