import { SKILL_CORE_COST, SKILL_MATERIALS, skillMaterialName } from '@/catalog/skillMaterials';
import type { SkillsReport } from '@/lib/offline/skillsTypes';
import {
	GRANDFATHERED_SKILLS,
	SKILL_BREAKTHROUGH_LEVELS,
	SKILL_ROSTER,
	SKILL_SLOTS,
	SKILL_XP_CAP,
	skillXpCeiling,
	isRosterSkillId,
	skillLevelOfXp,
	skillSlotsAt,
	type RosterSkillId,
} from '@/catalog/skillRoster';

// SERVER. The skillbook of Skills v2 (IDL-415): what the account knows about its skills. It lives in the ledger's lifetime stats (`stats.skillbook`), so it survives a rebirth and a change of class, like the crafting level and the Idols.
// Additive: every field is optional on the wire and read tolerantly; a row without it reads as the old game (Heal and Stun, level 1, in slots 1 and 2, Auto on). Nothing here changes a fight yet (IDL-416 gives the XP, IDL-417 the effects).

/** The stored skillbook. Levels are not stored: they follow from the XP (`skillLevelOfXp`), so a level can never drift from its XP and never passes the maximum. */
export interface Skillbook {
	/** Skill XP per skill id, only the skills that have some; capped at the XP of the maximum level */
	xp: Record<string, number>;
	/** Breakthrough stage per skill id (1 or 2; 0 is left out): kept to what the skill's level allows */
	stage: Record<string, number>;
	/** Skills unlocked with a core, on top of the two every character has and the class skill */
	unlocked: string[];
	/** The chosen loadout, slot by slot (null: an empty slot). `null` here = never chosen: the default of Heal then Stun applies. */
	loadout: (string | null)[] | null;
	/** Auto-use per slot. `null` = never set: every slot is on, as the old switch was by default. */
	auto: boolean[] | null;
}

export const emptySkillbook = (): Skillbook => ({ xp: {}, stage: {}, unlocked: [], loadout: null, auto: null });

const finite = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The stage a skill with this much XP may be at: stage 1 needs level 4, stage 2 level 8 */
export const maxStageFor = (xp: number): number => SKILL_BREAKTHROUGH_LEVELS.filter((level) => skillLevelOfXp(xp) >= level).length;

/** Reads the stored form tolerantly: unknown skills, bad numbers and a loadout that is not a list are dropped; XP is cut to the cap, a stage to what the level allows. */
export const readSkillbook = (raw: unknown): Skillbook => {
	const r = isRecord(raw) ? raw : {};
	const xp: Record<string, number> = {};
	if (isRecord(r.xp))
		for (const [id, value] of Object.entries(r.xp)) {
			const n = Math.min(SKILL_XP_CAP, Math.floor(finite(value)));
			if (isRosterSkillId(id) && n > 0) xp[id] = n;
		}
	const stage: Record<string, number> = {};
	if (isRecord(r.stage))
		for (const [id, value] of Object.entries(r.stage)) {
			const n = Math.min(Math.floor(finite(value)), maxStageFor(xp[id] ?? 0));
			if (isRosterSkillId(id) && n > 0) stage[id] = n;
		}
	const unlocked = Array.isArray(r.unlocked) ? [...new Set(r.unlocked.filter(isRosterSkillId))] : [];
	const loadout = Array.isArray(r.loadout)
		? Array.from({ length: SKILL_SLOTS }, (_, i) => (isRosterSkillId((r.loadout as unknown[])[i]) ? (r.loadout as string[])[i] : null))
		: null;
	const auto = Array.isArray(r.auto) ? Array.from({ length: SKILL_SLOTS }, (_, i) => (r.auto as unknown[])[i] !== false) : null;
	return { xp, stage, unlocked, loadout, auto };
};

export const isEmptySkillbook = (b: Skillbook): boolean =>
	Object.keys(b.xp).length === 0 && Object.keys(b.stage).length === 0 && b.unlocked.length === 0 && b.loadout === null && b.auto === null;

/** The stored form, each field left out while it holds nothing (an old row stays byte for byte what it was). */
export const skillbookToJson = (b: Skillbook): Record<string, unknown> => ({
	...(Object.keys(b.xp).length > 0 ? { xp: b.xp } : {}),
	...(Object.keys(b.stage).length > 0 ? { stage: b.stage } : {}),
	...(b.unlocked.length > 0 ? { unlocked: b.unlocked } : {}),
	...(b.loadout ? { loadout: b.loadout } : {}),
	...(b.auto ? { auto: b.auto } : {}),
});

/** A skill's level, 1 to 10 */
export const skillLevel = (b: Skillbook, id: RosterSkillId): number => skillLevelOfXp(b.xp[id] ?? 0);

/** A skill's breakthrough stage, 0 to 2 */
export const skillStage = (b: Skillbook, id: RosterSkillId): number => Math.min(b.stage[id] ?? 0, maxStageFor(b.xp[id] ?? 0));

/** Whether the account may use a skill at all: Heal and Stun always, the skill of the character's class, or one unlocked with a core. The character level still has to reach `unlockLevel` ({@link isUsable}). */
export const isUnlocked = (b: Skillbook, id: RosterSkillId, playerClass: unknown): boolean => {
	const def = SKILL_ROSTER[id];
	if (GRANDFATHERED_SKILLS.includes(id)) return true;
	if (def.kind === 'class') return def.playerClass === playerClass;
	return b.unlocked.includes(id);
};

/** Unlocked and the character high enough */
export const isUsable = (b: Skillbook, id: RosterSkillId, heroLevel: number, playerClass: unknown): boolean =>
	isUnlocked(b, id, playerClass) && heroLevel >= SKILL_ROSTER[id].unlockLevel;

/**
 * The loadout the fight reads: one entry per slot, null for an empty or closed slot. With nothing chosen it is Heal then Stun (what every character has today); a chosen entry that is not usable (a class skill of another class,
 * a level too low), appears twice, or sits in a slot the character level has not opened reads as empty. Changing class keeps every level; the other class's skill just reads as empty until the class comes back.
 */
export const loadoutOf = (b: Skillbook, heroLevel: number, playerClass: unknown): (RosterSkillId | null)[] => {
	const chosen = b.loadout ?? ['heal', 'stun', null];
	const open = skillSlotsAt(heroLevel);
	const seen = new Set<string>();
	return Array.from({ length: SKILL_SLOTS }, (_, slot) => {
		const id = chosen[slot];
		if (slot >= open || !isRosterSkillId(id) || seen.has(id) || !isUsable(b, id, heroLevel, playerClass)) return null;
		seen.add(id);
		return id;
	});
};

/** Auto-use per slot: on unless the player turned it off. */
export const autoOf = (b: Skillbook): boolean[] => Array.from({ length: SKILL_SLOTS }, (_, slot) => b.auto?.[slot] !== false);

export type SkillbookRefusal = 'in_fight' | 'unknown' | 'locked' | 'duplicate' | 'slots';

/**
 * Sets the loadout (and optionally Auto per slot), the way the server judges a request: only outside a fight, only skills the account can use now, no skill twice, nothing in a slot the character level has not opened. Free, and it
 * never touches XP, stages or cooldowns (levels are stored per skill).
 */
export const setLoadout = (
	b: Skillbook,
	slots: readonly (string | null)[],
	auto: readonly boolean[] | null,
	ctx: { heroLevel: number; playerClass: unknown; inFight: boolean },
): { ok: true; book: Skillbook } | { ok: false; reason: SkillbookRefusal } => {
	if (ctx.inFight) return { ok: false, reason: 'in_fight' };
	if (slots.length > SKILL_SLOTS) return { ok: false, reason: 'slots' };
	const open = skillSlotsAt(ctx.heroLevel);
	const next: (string | null)[] = [];
	for (let slot = 0; slot < SKILL_SLOTS; slot++) {
		const id = slots[slot] ?? null;
		if (id === null) {
			next.push(null);
			continue;
		}
		if (!isRosterSkillId(id)) return { ok: false, reason: 'unknown' };
		if (slot >= open) return { ok: false, reason: 'slots' };
		if (!isUsable(b, id, ctx.heroLevel, ctx.playerClass)) return { ok: false, reason: 'locked' };
		if (next.includes(id)) return { ok: false, reason: 'duplicate' };
		next.push(id);
	}
	return { ok: true, book: { ...b, loadout: next, auto: auto ? Array.from({ length: SKILL_SLOTS }, (_, i) => auto[i] !== false) : b.auto } };
};

/** Sets Auto per slot and nothing else: allowed in a fight too (it changes no loadout, XP, stage or cooldown). */
export const setAuto = (b: Skillbook, auto: readonly boolean[]): Skillbook => ({
	...b,
	auto: Array.from({ length: SKILL_SLOTS }, (_, i) => auto[i] !== false),
});

/**
 * Adds skill XP: nothing for an unknown skill or a non-positive amount. XP stops filling at a breakthrough level (4, 8) until the breakthrough is paid, and never goes above the XP of the maximum level (`skillXpCeiling`).
 * Whole XP only, so a level is never decided on a fraction.
 */
export const addSkillXp = (b: Skillbook, id: string, amount: number): Skillbook => {
	if (!isRosterSkillId(id) || !(amount > 0) || !Number.isFinite(amount)) return b;
	const next = Math.min(skillXpCeiling(b.stage[id] ?? 0), (b.xp[id] ?? 0) + Math.floor(amount));
	return next === (b.xp[id] ?? 0) ? b : { ...b, xp: { ...b.xp, [id]: next } };
};

export type UnlockRefusal = 'unknown' | 'not_needed' | 'already' | 'level' | 'no_core';

/** The crafting bag key of the core an unlock takes (a tier 2 core of the skill's school, no substitution by a higher one) */
export const unlockCoreKey = (id: RosterSkillId): string => `ing_${skillMaterialName(SKILL_ROSTER[id].school, SKILL_CORE_COST.unlock)}`;

/**
 * Unlocks a shared skill: the character must have reached its level and the crafting bag must hold one tier 2 core of its school, which is spent. Heal and Stun are always open and a class skill needs nothing ('not_needed').
 * Returns the new skillbook and the new crafting stock.
 */
export const unlockSkill = (
	b: Skillbook,
	stock: Readonly<Record<string, number>>,
	id: string,
	heroLevel: number,
): { ok: true; book: Skillbook; stock: Record<string, number> } | { ok: false; reason: UnlockRefusal } => {
	if (!isRosterSkillId(id)) return { ok: false, reason: 'unknown' };
	const def = SKILL_ROSTER[id];
	if (def.kind === 'class' || GRANDFATHERED_SKILLS.includes(id)) return { ok: false, reason: 'not_needed' };
	if (b.unlocked.includes(id)) return { ok: false, reason: 'already' };
	if (heroLevel < def.unlockLevel) return { ok: false, reason: 'level' };
	const key = unlockCoreKey(id);
	if ((stock[key] ?? 0) < 1) return { ok: false, reason: 'no_core' };
	const next = { ...stock, [key]: (stock[key] ?? 0) - 1 };
	if (next[key] <= 0) delete next[key];
	return { ok: true, book: { ...b, unlocked: [...b.unlocked, id] }, stock: next };
};

export type BreakRefusal = 'unknown' | 'complete' | 'not_ready' | 'no_core';

/** The crafting bag key of the core the next breakthrough of a skill takes: a tier 3 core of its school for the first, a tier 4 core for the second (no substitution by a higher one) */
export const breakthroughCoreKey = (id: RosterSkillId, stage: number): string =>
	`ing_${skillMaterialName(SKILL_ROSTER[id].school, stage <= 0 ? SKILL_CORE_COST.breakthrough1 : SKILL_CORE_COST.breakthrough2)}`;

/**
 * A breakthrough (IDL-418): the skill's XP bar has to be full at its wall (level 4, then level 8: `skillXpCeiling` of its stage), and one core is spent from the crafting bag, a tier 3 core of its school for the first and a tier 4 core for the
 * second. The stage goes up by one and the XP can fill again. A skill with both breakthroughs has none left ('complete').
 */
export const breakSkill = (
	b: Skillbook,
	stock: Readonly<Record<string, number>>,
	id: string,
): { ok: true; book: Skillbook; stock: Record<string, number> } | { ok: false; reason: BreakRefusal } => {
	if (!isRosterSkillId(id)) return { ok: false, reason: 'unknown' };
	const stage = b.stage[id] ?? 0;
	if (stage >= SKILL_BREAKTHROUGH_LEVELS.length) return { ok: false, reason: 'complete' };
	if ((b.xp[id] ?? 0) < skillXpCeiling(stage)) return { ok: false, reason: 'not_ready' };
	const key = breakthroughCoreKey(id, stage);
	if ((stock[key] ?? 0) < 1) return { ok: false, reason: 'no_core' };
	const next = { ...stock, [key]: (stock[key] ?? 0) - 1 };
	if (next[key] <= 0) delete next[key];
	return { ok: true, book: { ...b, stage: { ...b.stage, [id]: stage + 1 } }, stock: next };
};

/**
 * The skillbook as the browser is shown it (IDL-420): the XP and stages, the unlocks, the loadout the fight would read for this hero (`loadoutOf`), Auto per slot and the skill cores (tiers 2 to 4) in the crafting bag.
 * Nothing the player did not earn is in it, and nothing in it is trusted back: every request is judged again.
 */
export const skillsReportOf = (b: Skillbook, stock: Readonly<Record<string, number>>, heroLevel: number, playerClass: unknown): SkillsReport => {
	const cores: Record<string, number> = {};
	for (const piece of SKILL_MATERIALS) {
		const count = stock[`ing_${piece.name}`] ?? 0;
		if (piece.tier >= 2 && count > 0) cores[`ing_${piece.name}`] = count;
	}
	return { xp: { ...b.xp }, stage: { ...b.stage }, unlocked: [...b.unlocked], slots: loadoutOf(b, heroLevel, playerClass), auto: autoOf(b), cores };
};
