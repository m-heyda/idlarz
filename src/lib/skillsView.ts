import { SKILL_BREAKTHROUGHS } from '@/catalog/skillBreakthrough';
import { SKILL_EFFECT_SEC } from '@/catalog/skillEffects';
import { SKILL_CORE_COST, SKILL_SCHOOL_LABEL, skillMaterialLabel, type SkillSchool } from '@/catalog/skillMaterials';
import {
	ROSTER_IDS,
	SKILL_BREAKTHROUGH_LEVELS,
	SKILL_LEVEL_XP,
	SKILL_MAX_LEVEL,
	SKILL_ROSTER,
	SKILL_SLOT_LEVELS,
	SKILL_SLOTS,
	skillAtLevel,
	skillLevelOfXp,
	skillXpCeiling,
	type RosterSkillId,
} from '@/catalog/skillRoster';
import { SKILLS, skillDescription } from '@/catalog/skills';
import { PLAYER_CLASSES } from '@/config/playerClasses';
import { breakthroughCoreKey, isUnlocked, unlockCoreKey, type Skillbook } from '@/lib/offline/skillbook';
import type { SkillsReport } from '@/lib/offline/skillsTypes';

// The Skills tab as pure view logic (IDL-420): what each skill's row says, what the slots look like and what a click on one asks the server for. Everything is read from the server's `SkillsReport` and the catalog; nothing here decides anything, the server judges every request again.

/** Where a skill stands for this hero: usable now, waiting for a core, waiting for the character level, or belonging to another class */
export type SkillStatus = 'ready' | 'canUnlock' | 'needsCore' | 'lowLevel' | 'otherClass';

export interface SkillRow {
	id: RosterSkillId;
	name: string;
	/** Picture URL under /pixel/ */
	icon: string;
	status: SkillStatus;
	level: number;
	maxed: boolean;
	/** XP into the current level and the XP the level takes (both 0 at the maximum) */
	xpInto: number;
	xpStep: number;
	/** The bar is full and the next level waits for a breakthrough (levels 4 and 8, IDL-418) */
	atWall: boolean;
	stage: number;
	unlockLevel: number;
	school: SkillSchool;
	schoolLabel: string;
	/** The core an unlock takes and how many of it the bag holds */
	coreLabel: string;
	coresHave: number;
	/** The next breakthrough: the core it takes and how many the bag holds, whether the skill can break through now (the bar is full at its wall and a core is held), and the two breakthroughs with the level each comes at */
	breakCoreLabel: string;
	breakCoresHave: number;
	canBreak: boolean;
	breakthroughs: { level: number; text: string; reached: boolean }[];
	/** The slot it stands in (0 to 2), or null */
	slot: number | null;
	/** The name of the class a class skill belongs to */
	classLabel: string | null;
	kind: 'shared' | 'class';
}

export interface SlotView {
	open: boolean;
	/** The character level that opens it */
	opensAt: number;
	id: RosterSkillId | null;
	auto: boolean;
}

/** The report as the skillbook the shared rules read (the loadout and Auto are not needed for the status of a skill) */
const bookOf = (report: SkillsReport): Skillbook => ({ xp: report.xp, stage: report.stage, unlocked: report.unlocked, loadout: null, auto: null });

const pct = (x: number): string => `${Math.round(x * 100)}%`;
const tenths = (x: number): number => Math.round(x * 10) / 10;

/** What a skill's effect does at a level, in words built from the roster and effect numbers, so the text cannot drift from the rules. Heal and Stun read their own catalog numbers (their levels change nothing yet). */
export const skillText = (id: RosterSkillId, level: number): string => {
	if (id === 'heal' || id === 'stun') return `${skillDescription(SKILLS[id])} Its level does not change it yet.`;
	const n = skillAtLevel(id, level);
	switch (SKILL_ROSTER[id].effect) {
		case 'burn':
			return `Sets the monster alight: ${pct(n.power)} of your damage every second for ${SKILL_EFFECT_SEC.burnSec} s. Ignores armor.`;
		case 'poison':
			return `Poisons the monster: ${pct(n.power)} of your damage every second for ${SKILL_EFFECT_SEC.poisonSec} s. Ignores armor.`;
		case 'curse':
			return `The monster's hits do ${pct(n.power)} less for ${SKILL_EFFECT_SEC.curseSec} s. Bosses can resist it.`;
		case 'hit':
			return `One strike worth ${tenths(n.power)} of your hits.`;
		case 'critBoost':
			return `+${Math.round(n.power)}% crit chance for ${SKILL_EFFECT_SEC.focusSec} s.`;
		case 'attackSpeed':
			return `+${Math.round(n.power)}% attack speed for ${SKILL_EFFECT_SEC.hasteSec} s.`;
		case 'ward':
			return `A ward that absorbs damage up to ${pct(n.power)} of your max HP, for ${SKILL_EFFECT_SEC.wardSec} s.`;
		case 'doubleStrike':
			return `Two strikes: a full hit, then ${pct(n.power)} of one.`;
		case 'delayedHit':
			return `After ${SKILL_EFFECT_SEC.delayedHitSec} s a meteor lands for ${tenths(n.power)} of your hits.`;
		default:
			return '';
	}
};

/** The cost line of a skill at a level: mana and cooldown (Heal and Stun keep their own numbers) */
export const skillCost = (id: RosterSkillId, level: number): string => {
	if (id === 'heal' || id === 'stun') return `${SKILLS[id].manaCost} mana, ${SKILLS[id].cooldownSec} s cooldown`;
	const n = skillAtLevel(id, level);
	return `${Math.round(n.manaCost)} mana, ${Math.round(n.cooldownSec)} s cooldown`;
};

const rowOf = (report: SkillsReport, book: Skillbook, id: RosterSkillId, heroLevel: number, playerClass: unknown): SkillRow => {
	const def = SKILL_ROSTER[id];
	const xp = report.xp[id] ?? 0;
	const level = skillLevelOfXp(xp);
	const maxed = level >= SKILL_MAX_LEVEL;
	const stage = Math.min(report.stage[id] ?? 0, 2);
	const coresHave = report.cores[unlockCoreKey(id)] ?? 0;
	const unlocked = isUnlocked(book, id, playerClass);
	const atWall = !maxed && xp >= skillXpCeiling(stage);
	const breakCoresHave = stage < 2 ? (report.cores[breakthroughCoreKey(id, stage)] ?? 0) : 0;
	let status: SkillStatus;
	if (def.kind === 'class' && !unlocked) status = 'otherClass';
	else if (heroLevel < def.unlockLevel) status = 'lowLevel';
	else if (unlocked) status = 'ready';
	else status = coresHave > 0 ? 'canUnlock' : 'needsCore';
	const slot = report.slots.indexOf(id);
	return {
		id,
		name: def.name,
		icon: `/pixel/${def.icon}`,
		status,
		level,
		maxed,
		xpInto: maxed ? 0 : xp - SKILL_LEVEL_XP[level - 1],
		xpStep: maxed ? 0 : SKILL_LEVEL_XP[level] - SKILL_LEVEL_XP[level - 1],
		atWall,
		stage,
		unlockLevel: def.unlockLevel,
		school: def.school,
		schoolLabel: SKILL_SCHOOL_LABEL[def.school],
		coreLabel: skillMaterialLabel(def.school, SKILL_CORE_COST.unlock),
		coresHave,
		breakCoreLabel: skillMaterialLabel(def.school, stage === 0 ? SKILL_CORE_COST.breakthrough1 : SKILL_CORE_COST.breakthrough2),
		breakCoresHave,
		canBreak: atWall && stage < 2 && breakCoresHave > 0 && status === 'ready',
		breakthroughs: SKILL_BREAKTHROUGHS[id].map((effect, i) => ({ level: SKILL_BREAKTHROUGH_LEVELS[i], text: effect.text, reached: stage > i })),
		slot: slot >= 0 ? slot : null,
		classLabel: def.playerClass ? PLAYER_CLASSES[def.playerClass].label : null,
		kind: def.kind,
	};
};

/** The rows of the list: the hero's own class skill first, then the shared skills in roster order, then the skills of the other classes (greyed). */
export const skillRows = (report: SkillsReport, heroLevel: number, playerClass: unknown): SkillRow[] => {
	const book = bookOf(report);
	const rank = (row: SkillRow): number => (row.kind === 'class' ? (row.status === 'otherClass' ? 2 : 0) : 1);
	return ROSTER_IDS.map((id, index) => ({ row: rowOf(report, book, id, heroLevel, playerClass), index }))
		.sort((a, b) => rank(a.row) - rank(b.row) || a.index - b.index)
		.map(({ row }) => row);
};

/** The three slots as the tab shows them */
export const slotViews = (report: SkillsReport, heroLevel: number): SlotView[] =>
	Array.from({ length: SKILL_SLOTS }, (_, slot) => ({
		open: heroLevel >= SKILL_SLOT_LEVELS[slot],
		opensAt: SKILL_SLOT_LEVELS[slot],
		id: (report.slots[slot] as RosterSkillId | null) ?? null,
		auto: report.auto[slot] !== false,
	}));

/** The slots after putting a skill in one: it leaves the slot it was in, and a skill that stood in the target slot takes that old slot (a swap). */
export const placeInSlot = (slots: readonly (string | null)[], id: string, slot: number): (string | null)[] => {
	const next = Array.from({ length: SKILL_SLOTS }, (_, i) => slots[i] ?? null);
	const from = next.indexOf(id);
	const displaced = next[slot];
	next[slot] = id;
	if (from >= 0 && from !== slot) next[from] = displaced;
	return next;
};

/** The slots after emptying one */
export const clearSlot = (slots: readonly (string | null)[], slot: number): (string | null)[] =>
	Array.from({ length: SKILL_SLOTS }, (_, i) => (i === slot ? null : (slots[i] ?? null)));

/** The Auto list after switching one slot */
export const toggleAuto = (auto: readonly boolean[], slot: number): boolean[] =>
	Array.from({ length: SKILL_SLOTS }, (_, i) => (i === slot ? auto[i] === false : auto[i] !== false));

/** One slot of the fight hotbar */
export interface HotbarSlot {
	slot: number;
	open: boolean;
	/** The character level that opens it */
	opensAt: number;
	id: RosterSkillId | null;
	auto: boolean;
	level: number;
	name: string;
	icon: string;
	/** Exact mana cost and cooldown at the skill's level (what the server judges) */
	manaCost: number;
	cooldownSec: number;
	/** The tooltip text: the effect and the cost */
	text: string;
}

/** The three slots of the hotbar for this hero: the skill each holds with its numbers at its level, or the level the slot opens at. */
export const hotbarOf = (report: SkillsReport, heroLevel: number): HotbarSlot[] =>
	slotViews(report, heroLevel).map((view, slot): HotbarSlot => {
		const id = view.open ? view.id : null;
		const level = id ? skillLevelOfXp(report.xp[id] ?? 0) : 1;
		const numbers = id
			? id === 'heal' || id === 'stun'
				? { manaCost: SKILLS[id].manaCost, cooldownSec: SKILLS[id].cooldownSec }
				: skillAtLevel(id, level)
			: { manaCost: 0, cooldownSec: 0 };
		return {
			slot,
			open: view.open,
			opensAt: view.opensAt,
			id,
			auto: view.auto,
			level,
			name: id ? SKILL_ROSTER[id].name : '',
			icon: id ? `/pixel/${SKILL_ROSTER[id].icon}` : '',
			manaCost: numbers.manaCost,
			cooldownSec: numbers.cooldownSec,
			text: id ? `${skillText(id, level)} (${skillCost(id, level)})` : '',
		};
	});

/** The skill a class brings from level 1 (shown on the class pickers): its name, picture and the first sentence of what it does. Null for an unknown class. */
export const classSkillOf = (playerClass: unknown): { id: RosterSkillId; name: string; icon: string; line: string } | null => {
	const id = ROSTER_IDS.find((candidate) => SKILL_ROSTER[candidate].kind === 'class' && SKILL_ROSTER[candidate].playerClass === playerClass);
	if (!id) return null;
	const text = skillText(id, 1);
	return { id, name: SKILL_ROSTER[id].name, icon: `/pixel/${SKILL_ROSTER[id].icon}`, line: text.split('. ')[0].replace(/\.$/, '') + '.' };
};
