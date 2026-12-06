import { INITIAL_CHARACTER_STATS } from '@/config/character';
import type { ParagonId } from '@/config/paragon';
import { idolEconomy } from '@/lib/idolEconomy';
import { createWorld } from '@/utils/world';
import { ITEM_CATALOG, familyPieces } from '@/catalog';
import { GRADE_INFO } from '@/catalog/items/grades';
import { ARMOUR_SLOTS, LADDER, type Grade, type LadderCell } from '@/catalog/items/ladder';
import type { StoredSave } from '@/lib/cloudSave/pipeline';
import { COMBAT } from '@/config/combatConfig';
import type { PlayerClassId } from '@/config/playerClasses';
import { isBoss } from '@/lib/monsters';
import { runCombat, type CombatEnv } from '@/lib/offline/fight';
import { freshCombat, type FightEvent } from '@/lib/offline/fightTypes';
import { newLedger } from '@/lib/offline/ledger';
import { emptySkillbook, type Skillbook } from '@/lib/offline/skillbook';
import type { LifetimeStats } from '@/lib/offline/stats';
import type { MonsterKind, MonsterTicket } from '@/lib/offline/tickets';
import { savedVitals } from '@/lib/offline/profile';
import { plainItem as plain } from '@/lib/itemInstance';
import { calculateCombatStats, rebirthPoints, totalStatPoints } from '@/utils/game/character';
import { SKILL_LEVEL_XP } from '@/catalog/skillRoster';
import type { CharacterStats, Equipment, EquipmentSlot, MonsterType, WeaponType } from '@/types/game';

// A fight run by the server's own engine (lib/offline/fight.ts): used by scripts/fight-sim.ts to tune the monsters and the gear, and by
// tests/combat/fightBalance.test.ts to keep that tuning honest. The player swings at the weapon's attack speed, so there is no "click speed" any
// more: a fight is decided by gear, attributes, potions and skills alone. Pure apart from the sealed random stream, which a seed picks.

export const freshCharacter = (): CharacterStats => {
	const stats = { ...INITIAL_CHARACTER_STATS };
	return Object.assign(stats, calculateCombatStats(stats));
};

/** A character with attribute points spent on top of the starting 5 each (a level 30 character has about 25 to spend). */
export const spentCharacter = (spend: Partial<Pick<CharacterStats, 'strength' | 'dexterity' | 'intelligence' | 'vitality' | 'charisma'>>): CharacterStats => {
	const stats = { ...INITIAL_CHARACTER_STATS };
	for (const [key, points] of Object.entries(spend)) (stats as unknown as Record<string, number>)[key] += points ?? 0;
	return Object.assign(stats, calculateCombatStats(stats));
};

/**
 * Every piece of a set worn, plus a weapon (and the set's own off hand is part of the set). Both rings are filled. Items are plain: their
 * authored level, neutral quality, no affixes. The belt (the Obsidian belt) is left out until its stats are live (IDL-138): this is the kit
 * the game's balance is tested against, and a piece nobody can get is not part of it; `ladderKit` (tests/builders.ts) wears them.
 */
export const fullSet = (setId: string, weapon?: string): Equipment => {
	const eq: Equipment = {};
	for (const id of familyPieces(setId)) {
		if (ITEM_CATALOG[id].slot === 'belt') continue;
		const slot = ITEM_CATALOG[id].slot!;
		if (slot === 'ring') eq.ring1 = eq.ring2 = plain(id);
		else eq[slot as EquipmentSlot] = plain(id);
	}
	if (weapon) eq.mainHand = plain(weapon);
	return eq;
};

/**
 * A full kit of one ladder grade: all 13 slots plus the belt (both rings), `weapon` as the main hand (a sword by default; special sets wear their own). Items are plain: authored level, neutral quality, no affixes. Grades above the live ones are disabled data, fine for a fight but nothing a player can have yet.
 *
 * Test and simulation helper: a full kit of one ladder grade, so fight balance (`fight-sim`, `monster-ladder`, `fightBalance`) is pinned to grades rather than to named legacy sets.
 *
 * @category Loot/Items
 * @order 9
 */
export const kit = (grade: Grade, weapon: WeaponType = 'sword'): Equipment => {
	const row = LADDER[grade];
	// every piece at the start of the grade's window, so a piece that predates the ladder (authored at a lower level) is not a grade behind
	const plainItem = (id: string) => {
		const item = plain(id);
		return { ...item, level: Math.max(item.level, GRADE_INFO[grade].levels[0]) };
	};
	const eq: Equipment = {};
	for (const slot of ARMOUR_SLOTS) {
		const id = row[slot];
		if (!id) throw new Error(`kit(${grade}): no ${slot}`);
		if (slot === 'ring') eq.ring1 = eq.ring2 = plainItem(id);
		else eq[slot] = plainItem(id);
	}
	const special = grade === 'S1' || grade === 'S2' || grade === 'S3';
	const hand = (special ? row.weapon : row[weapon as LadderCell]) ?? row.sword;
	const offHand = special ? row.offHand : row.shield;
	if (hand) eq.mainHand = plainItem(hand);
	if (offHand) eq.offHand = plainItem(offHand);
	return eq;
};

/** The same gear at another item level (what a monster of that level drops, or what the world level has produced by then). */
export const atItemLevel = (equipment: Equipment, level: number): Equipment =>
	Object.fromEntries(Object.entries(equipment).map(([slot, item]) => [slot, item ? { ...item, level } : item])) as Equipment;

/**
 * The heroes the late game is tuned against (owner 2026-12-06, "make the last cinder boss killable"): what a player who has done five rebirths brings to the Battlefield and its boss, the Cinder Warlord. `docs/generated/monster-ladder.md` shows their win rates against the rebirth biomes' monsters at the levels a rebirth-5 player meets them, and `tests/combat/rebirthBoss.test.ts` keeps the tuning honest.
 *
 * - **steady**: the pacing sim's `human-rebirth6` profile at its fifth rebirth (it reaches level 57 there and 60 a week into the next run, `docs/generated/pace-baseline.json`), wearing the Obsidian set (G6) and the Titan Maul (the legendary weapon of the chests and bosses) at item level 70, what the Battlefield normals and the Blight drop by then.
 * - **strong**: the hardcore pace at the fifth rebirth (`hardcore-rebirth6-x10`, level 75), the same gear at item level 80.
 *
 * Both spend their points like the skill sim's hero (15 % Intelligence, the rest 55 : 45 Strength : Vitality) on top of the `attributePointsPerRebirth` of five rebirths, wear Heal and Stun at level 5 (first breakthrough) and their class skill at level 8 (both breakthroughs) in the three slots, and carry 5 Greater Healing Potions. No Paragon: it starts at level 100.
 *
 * @category Combat/Balance
 * @order 20
 */
export const REBIRTH_HEROES = {
	steady: { label: 'steady (level 60, item level 70)', level: 60, itemLevel: 70, rebirths: 5 },
	strong: { label: 'strong (level 75, item level 80)', level: 75, itemLevel: 80, rebirths: 5 },
} as const;

/**
 * The same two heroes one rebirth later, for the Lava Fields (rebirth 6, IDL-371) and their boss, the Magma Tyrant: the steady player a few levels on with the gear the Battlefield drops, the strong one
 * at level 80. Same build and kit as {@link REBIRTH_HEROES}; `tests/combat/rebirthBoss.test.ts` and the ladder's "Rebirth 6" section use them.
 *
 * @category Combat/Balance
 * @order 21
 */
export const LAVA_HEROES = {
	steady: { label: 'steady (level 64, item level 76)', level: 64, itemLevel: 76, rebirths: 6 },
	strong: { label: 'strong (level 80, item level 86)', level: 80, itemLevel: 86, rebirths: 6 },
} as const;

/** The class skill each class wears in the third slot */
export const CLASS_SKILL: Record<PlayerClassId, string> = { warrior: 'whirlwind', paladin: 'jade_spire', ranger: 'chain_orbs', mage: 'void_meteor' };

/** A fight of one of the {@link REBIRTH_HEROES} as a class, ready for `simulateMany` (add the monster) */
export const rebirthHeroInput = (
	hero: keyof typeof REBIRTH_HEROES,
	playerClass: PlayerClassId,
	heroes: typeof REBIRTH_HEROES | typeof LAVA_HEROES = REBIRTH_HEROES,
): Omit<SimInput, 'seed' | 'monster'> => {
	const { level, itemLevel, rebirths } = heroes[hero];
	const points = totalStatPoints(level) + rebirthPoints(rebirths);
	const intelligence = Math.round(points * 0.15);
	const strength = Math.round((points - intelligence) * 0.55);
	const skill = CLASS_SKILL[playerClass];
	const skillbook = emptySkillbook();
	skillbook.xp = { heal: SKILL_LEVEL_XP[4], stun: SKILL_LEVEL_XP[4], [skill]: SKILL_LEVEL_XP[7] };
	skillbook.stage = { heal: 1, stun: 1, [skill]: 2 };
	skillbook.loadout = ['heal', 'stun', skill];
	return {
		equipment: atItemLevel(fullSet('obsidian', 'titan_maul'), itemLevel),
		character: spentCharacter({ strength, intelligence, vitality: points - intelligence - strength }),
		level,
		playerClass,
		skillbook,
		potions: [{ id: 'potion_greater', qty: 5 }],
		autoUse: true,
	};
};

export interface SimInput {
	equipment: Equipment;
	monster: { type: MonsterType; level: number };
	character?: CharacterStats;
	/** Potions in the bag, by catalog id (auto-use drinks them below the preset HP) */
	potions?: { id: string; qty: number }[];
	/** The character level: skills unlock with it (the default 1 has neither Heal nor Stun) */
	level?: number;
	/** Paragon points spent (see `SimSetup`) */
	paragon?: SimSetup['paragon'];
	/** Auto-use switched on (the default): potions and the skills of the loadout by their own rules */
	autoUse?: boolean;
	/** The hero's class and skillbook (levels, breakthroughs, loadout); absent: no class and Heal then Stun, as before Skills v2 */
	playerClass?: PlayerClassId;
	skillbook?: Skillbook;
	/** Picks the sealed random stream, so a table is reproducible */
	seed: string;
}

export interface SimResult {
	won: boolean;
	outcome: 'won' | 'timeout' | 'defeated' | 'stalled';
	timeSec: number;
	hpLeftFraction: number;
	/** The skill XP the fight gave, by skill (the skills' casts that did something; empty without skills) */
	skillXp: Record<string, number>;
	/** The lifetime counters after the fight (what a kill counted: skill fragments, bosses, ...) */
	stats: LifetimeStats;
}

const SECRET = 'fight-sim-secret-0123456789';
const START = 1_000_000;

const BASE_KEYS = ['strength', 'dexterity', 'intelligence', 'vitality', 'charisma'] as const;

export interface SimSetup {
	equipment?: Equipment;
	character?: CharacterStats;
	potions?: { id: string; qty: number }[];
	level?: number;
	/** The hero's class (absent: none, as a save from before classes), for the class skills of Skills v2 */
	playerClass?: PlayerClassId;
	/** The skillbook of the ledger (absent: none, which plays as Heal then Stun) */
	skillbook?: Skillbook;
	/** Paragon points spent, by upgrade id (`PARAGON_UPGRADES`): the combat ones reach the fight profile through the same `idolFx` record the save pipeline stamps; absent = none, the fight is exactly the one without */
	paragon?: Partial<Record<ParagonId, number>>;
	/** The monsters waiting on the map, placed (ticket numbers count up from 1) */
	monsters: { type: MonsterType; level: number; lucky?: boolean }[];
	seed: string;
}

/** The `idolFx` the save pipeline stamps for the combat bonuses of the Paragon points (nothing with none, so a fight without paragon is unchanged) */
const paragonFx = (paragon: SimSetup['paragon']) => {
	if (!paragon) return {};
	const idol = idolEconomy(createWorld([]), {}, paragon);
	return {
		idolFx: {
			damagePct: idol.damagePct,
			hpArmorPct: idol.hpArmorPct,
			maxHpPct: idol.maxHpPct,
			critDamagePct: idol.critDamagePct,
			lifeLeechPct: idol.lifeLeechPct,
			bossTimerSec: idol.bossTimerSec,
			potionPowerPct: idol.potionPowerPct,
		},
	};
};

/** A player, a map with monsters on it and the server clock at `START`: what the fight engine runs on (for the sim and for engine tests). */
export const simSetup = ({
	equipment = {},
	character = freshCharacter(),
	potions = [],
	level = 1,
	playerClass,
	skillbook,
	paragon,
	monsters,
	seed,
}: SimSetup) => {
	const characterStats: Record<string, number> = { availablePoints: 0 };
	for (const key of BASE_KEYS) characterStats[key] = character[key];
	const core = {
		equipment,
		characterStats,
		level: { level, progress: 0 },
		...(playerClass ? { playerClass } : {}),
		bag: potions.map((p) => ({ id: p.id, qty: p.qty })),
		...paragonFx(paragon),
	};
	const stored = { core, summary: { derived: { luck: 0, goldFind: 0 }, rates: { gold: 1, xp: 1 }, xpGainPct: 0 } } as unknown as StoredSave;
	const base = newLedger(START * 1000, COMBAT.auto.minRebirths);
	let n = 0;
	const ticket = (m: SimSetup['monsters'][number], kind: MonsterKind): MonsterTicket => ({
		n: ++n,
		at: START,
		kind,
		lucky: m.lucky ?? false,
		x: 2 + n,
		y: 3,
		spawnLevel: m.level,
		type: m.type,
	});
	const normals = monsters.filter((m) => !isBoss(m.type)).map((m) => ticket(m, 'normal'));
	const bossDef = monsters.find((m) => isBoss(m.type));
	// the sim lets the engine pick the monsters one after the other, so auto-battle is on (a new player starts with it off)
	const vitals = savedVitals(core);
	const combat = { ...freshCombat(START, vitals.hp, vitals.mp), autoBattle: true };
	const ledger = {
		...base,
		...(skillbook ? { stats: { ...base.stats, skillbook } } : {}),
		runId: 1,
		combat,
		bank: { ...base.bank, accAt: START, monsters: [...normals, ...(bossDef ? [ticket(bossDef, 'boss')] : [])] },
	};
	const env = (nowSec: number): CombatEnv => ({ secret: SECRET, userId: seed, stored, nowSec });
	return { ledger, env, start: START, stored };
};

export const simulateFight = ({
	equipment,
	monster,
	character,
	potions,
	level,
	playerClass,
	skillbook,
	paragon,
	autoUse = true,
	seed,
}: SimInput): SimResult => {
	const { ledger, env } = simSetup({ equipment, character, potions, level, playerClass, skillbook, paragon, monsters: [monster], seed });

	// the first request fights the monster (a click on it, so auto-battle's win-chance gate does not decide); then the clock runs on one second at a time until the fight is decided
	let state = runCombat(ledger, env(START), { autoUse, commands: [{ kind: 'fight', n: 1 }] }).ledger;
	const maxHp = state.combat!.fight?.profile.maxHp ?? 1;
	let now = START;
	const seen: FightEvent[] = [];
	for (let i = 0; i < 700 && state.combat!.fight; i++) {
		now += 1;
		state = runCombat(state, env(now)).ledger;
		seen.push(...state.combat!.log.filter((e) => e.no > (seen[seen.length - 1]?.no ?? 0)));
	}
	const end = seen.find((e) => e.kind === 'won' || e.kind === 'defeated' || e.kind === 'timeout');
	const hp = state.combat!.hp;
	const skillXp: Record<string, number> = {};
	for (const [id, xp] of Object.entries(state.stats.skillbook.xp)) skillXp[id] = xp - (ledger.stats.skillbook.xp[id] ?? 0);
	if (!end) return { won: false, outcome: 'stalled', timeSec: now - START, hpLeftFraction: hp / maxHp, skillXp, stats: state.stats };
	const outcome = end.kind as 'won' | 'defeated' | 'timeout';
	return { won: outcome === 'won', outcome, timeSec: end.t - START, hpLeftFraction: outcome === 'won' ? hp / maxHp : 0, skillXp, stats: state.stats };
};

export interface SimSummary {
	winRate: number;
	meanTimeSec: number; // of the wins
	meanHpLeft: number; // of the wins, as a fraction of max HP
}

/** Runs the fight `runs` times (each with its own sealed stream). */
export const simulateMany = (input: Omit<SimInput, 'seed'>, runs: number, seedBase = 'sim'): SimSummary => {
	let wins = 0;
	let time = 0;
	let hpLeft = 0;
	for (let i = 0; i < runs; i++) {
		const r = simulateFight({ ...input, seed: `${seedBase}-${i}` });
		if (r.won) {
			wins++;
			time += r.timeSec;
			hpLeft += r.hpLeftFraction;
		}
	}
	return { winRate: wins / runs, meanTimeSec: wins ? time / wins : NaN, meanHpLeft: wins ? hpLeft / wins : NaN };
};

/**
 * The Paragon combat gate (docs/plan/paragon.md, IDL-187): what the combat upgrades may and may not do to a fight. Paragon is for long play after level 100, so it must make fights faster and safer, never take the place of gear: a kit two grades
 * behind a boss loses at paragon 0, and has to keep losing with every capped combat upgrade full and 100 points in each of Damage and Maximum life (275 points, a realistic spend by paragon 300); the very top of the curve (4,075 points) must still leave a
 * boss fight lasting several seconds, never a one-shot. `scripts/fight-sim.ts` prints the table and `tests/combat/paragonFight.test.ts` runs the gate.
 */
export const PARAGON_COMBAT_CAPS = { critDamage: 25, bossTimer: 25, lifeLeech: 25 } as const;

/** The spends the combat table shows: name, and the points by upgrade (the capped three are always full except in the first row) */
export const PARAGON_COMBAT_SPENDS: { name: string; paragon: Partial<Record<ParagonId, number>> | undefined }[] = [
	{ name: 'no paragon', paragon: undefined },
	{ name: 'capped three (75 points)', paragon: { ...PARAGON_COMBAT_CAPS } },
	{ name: '+100 Damage, +100 Max life (275)', paragon: { ...PARAGON_COMBAT_CAPS, damage: 100, maxLife: 100 } },
	{ name: '+500 / +500 (1,075)', paragon: { ...PARAGON_COMBAT_CAPS, damage: 500, maxLife: 500 } },
	{ name: '+2,000 / +2,000 (4,075)', paragon: { ...PARAGON_COMBAT_CAPS, damage: 2000, maxLife: 2000 } },
];

/** The most a kit two grades behind may win at the realistic spend (the third row above): a nudge on a close fight, never a way to win most of them */
export const PARAGON_BEHIND_WIN_MAX = 0.25;
/** The least a boss fight lasts, in seconds, with the biggest spend (the last row): paragon may speed fights up, not remove them */
export const PARAGON_FIGHT_MIN_SEC = 15;
