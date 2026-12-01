import { isRosterSkillId } from '@/catalog/skillRoster';
import type { BreakRefusal, SkillbookRefusal, UnlockRefusal } from '@/lib/offline/skillbook';

// What goes over the wire for /api/skills (IDL-420). Kept apart from the server logic so the browser can import it (no node:crypto, no database).

/**
 * What the browser needs to draw the Skills tab and the hotbar, attached to every online answer (like the bestiary): the account's skill XP and breakthrough stages, the skills unlocked with a core, the loadout the fight reads (slot by slot,
 * null for an empty or a closed slot), Auto per slot, and the skill cores in the crafting bag by crafting-bag key (`ing_skill_fire_2`). Levels are not sent: they follow from the XP (`skillLevelOfXp`).
 */
export interface SkillsReport {
	xp: Record<string, number>;
	stage: Record<string, number>;
	unlocked: string[];
	slots: (string | null)[];
	auto: boolean[];
	cores: Record<string, number>;
}

export type SkillsRequest =
	| { action: 'sync' }
	| { action: 'loadout'; slots: (string | null)[]; auto?: boolean[] }
	/** Auto per slot only: allowed in a fight too (the hotbar's switches) */
	| { action: 'auto'; auto: boolean[] }
	| { action: 'unlock'; id: string }
	/** Spends a core on the next breakthrough of a skill whose XP bar is full at its wall */
	| { action: 'break'; id: string };

export type SkillsRefusal = SkillbookRefusal | UnlockRefusal | BreakRefusal;

/** What /api/skills answers. The report rides along on every online answer; `message` is the line to show a refusal with. */
export interface SkillsReply {
	ok: boolean;
	reason?: SkillsRefusal;
	message?: string;
	serverNowSec: number;
	skills?: SkillsReport;
}

/** The body of a /api/skills request, checked: three slots at most, each a skill id or null; `auto` a list of booleans. Null = refuse. Shared by the route and the guest dispatcher. */
export const parseSkillsBody = (body: Record<string, unknown>): SkillsRequest | null => {
	if (body.action === 'sync') return { action: 'sync' };
	if (body.action === 'break') return typeof body.id === 'string' && isRosterSkillId(body.id) ? { action: 'break', id: body.id } : null;
	if (body.action === 'unlock') return typeof body.id === 'string' && isRosterSkillId(body.id) ? { action: 'unlock', id: body.id } : null;
	if (body.action === 'auto')
		return Array.isArray(body.auto) && body.auto.length <= 3 && body.auto.every((on) => typeof on === 'boolean')
			? { action: 'auto', auto: body.auto as boolean[] }
			: null;
	if (body.action !== 'loadout' || !Array.isArray(body.slots) || body.slots.length > 3) return null;
	if (!body.slots.every((slot) => slot === null || (typeof slot === 'string' && isRosterSkillId(slot)))) return null;
	if (body.auto !== undefined && !(Array.isArray(body.auto) && body.auto.length <= 3 && body.auto.every((on) => typeof on === 'boolean'))) return null;
	return { action: 'loadout', slots: body.slots as (string | null)[], ...(body.auto ? { auto: body.auto as boolean[] } : {}) };
};

/** The messages for a refused request (what the browser shows with `notify`) */
export const SKILLS_REFUSAL_MESSAGE: Readonly<Record<SkillsRefusal, string>> = {
	in_fight: 'You cannot change your skills during a fight.',
	unknown: 'That skill does not exist.',
	locked: 'That skill is not unlocked yet.',
	duplicate: 'A skill can only be in one slot.',
	slots: 'That slot is not open yet.',
	not_needed: 'That skill is already open to you.',
	already: 'You already unlocked that skill.',
	level: 'Your character is not high enough for that skill yet.',
	no_core: 'You need a core of the skill’s school.',
	complete: 'That skill has both its breakthroughs.',
	not_ready: 'Its XP bar is not full yet.',
};
