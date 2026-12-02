import type { ActiveBuff } from '@/lib/buffs';
import type { RosterSkillId } from '@/catalog/skillRoster';
import type { Drop, MonsterType } from '@/types/game';

// The shapes of server-run combat: what the ledger keeps (CombatState), what the engine says happened (FightEvent) and what the browser
// is shown (CombatView). Plain data, no node imports, so the client can import it.

/** What the player brings to a fight, worked out from the last accepted save when the fight starts and then frozen for that fight. */
export interface PlayerProfile {
	level: number;
	maxHp: number;
	maxMp: number;
	/** Damage of one swing before crits (gear damage times the attribute bonus of the weapon type) */
	hit: number;
	/** Crit chance and the share of crits that become super crits (0-1), and the extra damage the attributes put on crits (1 = none) */
	crit: number;
	superCrit: number;
	critExtra: number;
	/** Swings per second (the weapon's attack speed and Dexterity) */
	attacksPerSec: number;
	armor: number;
	/** Chance (0-1) that a monster's hit misses */
	dodge: number;
	/** Life Leech in % of the damage dealt */
	leechPct: number;
	/** Gear regeneration per second (works in fights too) and mana regeneration per second */
	hpRegen: number;
	mpRegen: number;
	/** What a Heal restores */
	heal: number;
	/** The belt's numbers (lib/potionBelt.ts): the shared potion cooldown in seconds, the multiplier on a potion's healing and the potion stacks on the hotkey bar. Absent in a fight stored before belts: the base values */
	potionCooldownSec?: number;
	potionPower?: number;
	potionSlots?: number;
	/** A worn legendary's handlers (absent: none): a crit sets the monster alight for this % of the hit per second (Burn), and the chance in % that a potion drunk in a fight is not used up (Potion refund) */
	burnPct?: number;
	potionRefundPct?: number;
	/** The gear's combat stats of IDL-176 (absent: none, so a profile without them is the one there was before): % of a monster's armor ignored, % of a monster's hit returned, % of max HP restored per kill */
	armorPenPct?: number;
	thornsPct?: number;
	healOnKillPct?: number;
	/** Seconds the gear's Boss Timer (IDL-176) adds to a boss fight's clock (absent: none) */
	bossTimerSec?: number;
}

/** The one fight a player has open. The monster stands on its ticket; the player's numbers are frozen in `profile`. */
export interface FightRecord {
	/** Ticket number of the monster, and what it is */
	n: number;
	type: MonsterType;
	/** Its level when the fight began (its HP, attack and armor stay what that level gave) */
	level: number;
	lucky: boolean;
	monsterHp: number;
	monsterMaxHp: number;
	/** Seconds of winding up towards the next swing of the player and of the monster */
	playerTimer: number;
	monsterTimer: number;
	/** Seconds the monster stays stunned: its timer does not run */
	stunLeft: number;
	/** Damage the hero has taken in this fight (absent: none yet); a win with none counts towards Untouched (`LifetimeStats.flawless`) */
	hurt?: number;
	/** Venom (a boss modifier): the poison on the hero, `stacks` of it for `leftSec` more seconds; `acc` is the damage not yet reported as an event. Absent: not poisoned. */
	poison?: { stacks: number; leftSec: number; acc: number };
	/** Burn (a legendary's handler): the monster is alight, taking `perSec` damage for `leftSec` more seconds. A new crit replaces it (never stacks). Absent: not burning. */
	burn?: { leftSec: number; perSec: number };
	/** What the hero's Skills v2 casts have set going in this fight (IDL-417; absent: nothing) */
	skillFx?: SkillFx;
	/** Seconds the fight has lasted, and what is left of a boss's clock (null: no clock) */
	elapsed: number;
	timeLeftSec: number | null;
	/** Ordinal of the fight in this run (its random numbers are sealed on it) and how many have been drawn */
	ord: number;
	seq: number;
	profile: PlayerProfile;
	/** The place on the map, for the picture */
	x: number;
	y: number;
}

/** A damage over time on the monster: `perSec` damage (per stack) for `leftSec` more seconds. The breakthroughs add stacks, a share of extra damage the burning monster takes, and a cut of its armor while it is poisoned. */
export interface SkillDot {
	leftSec: number;
	perSec: number;
	stacks?: number;
	exposePct?: number;
	armorCutPct?: number;
}

/** The effects the hero's skills have on an open fight. Each is replaced, never stacked, by a new cast of the same skill (except a Poison with stacks). The breakthrough fields (IDL-418) are only there when the skill has reached the stage. */
export interface SkillFx {
	/** Flame Hand and Poison */
	burn?: SkillDot;
	poison?: SkillDot;
	/** Evil Eye: the monster's hits do `pct` % less for `leftSec` more seconds; `noCrit`: and it cannot crit */
	curse?: { leftSec: number; pct: number; noCrit?: boolean };
	/** Jade Spire: `hp` more damage is absorbed before the hero's HP, for `leftSec` more seconds; `reflectPct` of what it absorbs hits the monster; `renewHp` is the ward it renews into once when it breaks */
	ward?: { hp: number; leftSec: number; reflectPct?: number; renewHp?: number };
	/** Void Meteor: a hit of `mult` times the hero's hit lands in `inSec` seconds, leaving a burn of `burnShare` of the hero's damage per second for `burnSec` */
	meteor?: { inSec: number; mult: number; burnShare?: number; burnSec?: number };
	/** Whirlwind: `pct` % more swings per second for `leftSec` more seconds; a second burst follows when `rebound`; `leechPct` % of the damage dealt heals the hero */
	haste?: { leftSec: number; pct: number; rebound?: boolean; leechPct?: number };
	/** Starburst: `points` more crit chance points (0 to 100) for `leftSec` more seconds, `critDmgPct` % more crit damage, `manaPerCrit` mana back on each crit */
	focus?: { leftSec: number; points: number; critDmgPct?: number; manaPerCrit?: number };
	/** Heal's regeneration tail: the hero gets `hpPerSec` for `leftSec` more seconds */
	mend?: { leftSec: number; hpPerSec: number };
	/** Stun's exposure: the monster takes `pct` % more damage for `leftSec` more seconds */
	exposed?: { leftSec: number; pct: number };
	/** Stun's daze and the orbs' slow: after `waitSec` seconds the monster's attacks are `pct` % slower for `leftSec` seconds */
	slow?: { waitSec: number; leftSec: number; pct: number };
}

/** Heal, Stun and the potion always have a cooldown; a skill of Skills v2 has one once it has been cast (absent: ready). */
export type Cooldowns = { heal: number; stun: number; potion: number } & Partial<Record<RosterSkillId, number>>;

/** One thing that happened, numbered so a browser that asks "since 41" gets each one exactly once. */
export interface FightEvent {
	no: number;
	/** Server clock (epoch seconds) */
	t: number;
	kind:
		| 'engage'
		| 'hit'
		| 'crit'
		| 'super'
		| 'hurt'
		| 'dodged'
		| 'heal'
		| 'potion'
		| 'stun'
		| 'skill'
		| 'resist'
		| 'poison'
		| 'won'
		| 'defeated'
		| 'timeout'
		| 'retreat'
		| 'paused';
	/** Damage dealt/taken or HP healed */
	amount?: number;
	/** `hurt` by a crit */
	crit?: boolean;
	/** The potion that was drunk, or the skill that was cast (`skill`) */
	id?: string;
	/** The monster's ticket and name (`engage`, `won`, `defeated`, `timeout`, `retreat`) */
	n?: number;
	type?: MonsterType;
	level?: number;
	/**
	 * What a kill paid (`won`). The server has already put the drops where they go: `stored` is what went into the bag, `convertedGold` what
	 * the ones that did not fit were worth and `autoSold` what the auto-sell filter sold; the gold the player gets is `gold` plus those two.
	 */
	reward?: {
		gold: number;
		xp: number;
		hide?: number;
		items: Drop[];
		stored?: Drop[];
		convertedGold?: number;
		autoSold?: { count: number; gold: number };
		pity: Record<string, number>;
		lucky: boolean;
	};
}

/** The server's record of a player's combat: vitals, cooldowns, the open fight and the switches. Lives in the ledger. */
export interface CombatState {
	/** Server clock (epoch seconds) the vitals, cooldowns and the fight are simulated up to */
	at: number;
	hp: number;
	mp: number;
	cd: Cooldowns;
	fight: FightRecord | null;
	autoBattle: boolean;
	autoUse: boolean;
	/** Fights started this run */
	ord: number;
	/** Monsters that beat the player (or ran out the clock) by ticket number: not tried again before this (epoch seconds) */
	retryAt: Record<string, number>;
	/** Ticket numbers of the monsters waiting to be fought after the open fight, in the order clicked (@category Combat). Rows from before have none: read it as empty. */
	queue: number[];
	/** Defeats in a row since the last win (absent: none); at `COMBAT.auto.pauseAfterDefeats` auto-battle switches itself off and this goes back to 0. Rows from before have none. */
	defeatStreak?: number;
	/** A heal over time from a potion (`regen` effect): HP per second until the second `untilSec` (absent: none) */
	regen?: { hpPerSec: number; untilSec: number };
	/** Number of the last event, and the most recent ones */
	eventNo: number;
	log: FightEvent[];
}

/** The log keeps this many events, dropping the cosmetic ones (swings) first: a result (a win with its loot, a potion drunk) stays until the browser has acknowledged it, up to the hard cap. */
export const LOG_KEEP = 40;
export const LOG_HARD_CAP = 100;
/** The events that tell a hotkey did something: a potion drunk, a heal, a stun that landed or was resisted, a skill cast. The answer to a `use` says `accepted` when one of these is new (so every cast must leave one). */
export const CAST_EVENT_KINDS: ReadonlySet<string> = new Set(['potion', 'heal', 'stun', 'skill', 'resist']);

export const COSMETIC_EVENTS: ReadonlySet<FightEvent['kind']> = new Set(['hit', 'crit', 'super', 'hurt', 'dodged', 'poison']);

export const freshCooldowns = (): Cooldowns => ({ heal: 0, stun: 0, potion: 0 });

export const freshCombat = (nowSec: number, hp: number, mp: number): CombatState => ({
	at: nowSec,
	hp,
	mp,
	cd: freshCooldowns(),
	fight: null,
	autoBattle: false,
	autoUse: true,
	ord: 0,
	retryAt: {},
	queue: [],
	eventNo: 0,
	log: [],
});

/** What the player asks for by hand: a hotkey, or a click on a monster (`n` is its ticket number). */
export type CombatCommand =
	| { kind: 'potion'; id: string }
	| { kind: 'skill'; id: RosterSkillId }
	| { kind: 'fight'; n: number }
	| { kind: 'unqueue'; n: number };

/** What a click on a monster did while a fight was open: it joined the queue, left it again (a second click), or was refused. */
export type QueueResult = 'queued' | 'removed' | 'full' | 'refused';

/** The fight as the browser sees it (the numbers it needs to draw the panel and the map). */
export interface FightView {
	n: number;
	type: MonsterType;
	level: number;
	lucky: boolean;
	monsterHp: number;
	monsterMaxHp: number;
	stunLeft: number;
	timeLeftSec: number | null;
	x: number;
	y: number;
}

/** The kinds of animated event a plan carries, by the index its `fx` rows use. */
export const PLAN_FX_KINDS = ['hit', 'crit', 'super', 'hurt', 'hurtCrit', 'heal', 'stun', 'resist', 'poison'] as const;

/**
 * Where an open fight is going, so the browser can animate it and ask again only when it is over: the server runs the fight to its end on a copy.
 * `samples` are `[seconds from the view's `at`, hero HP, monster HP, hero mana]` (first row at 0, last at the end, linear in between; the mana
 * column may be missing on a plan from an older server); `fx` are the swings and spells to fly, `[seconds from the view, index into PLAN_FX_KINDS,
 * amount]`. A hotkey, a click or any other command makes a new plan.
 */
export interface FightPlan {
	endsInSec: number;
	outcome: 'won' | 'defeated' | 'timeout' | 'retreat';
	samples: [number, number, number, number?][];
	fx: [number, number, number][];
	/** The casts the plan makes (Auto's too): `[seconds from the view, skill or potion id, the cooldown it starts]`, so the hotbar shows a cooldown the server started between two answers. Absent on a plan from an older server. */
	casts?: [number, string, number][];
}

export interface CombatView {
	hp: number;
	mp: number;
	maxHp: number;
	maxMp: number;
	cd: Cooldowns;
	fight: FightView | null;
	/** The open fight run to its end (left out when there is none, or the server is `behind`): the browser polls again when it is over */
	plan?: FightPlan;
	autoBattle: boolean;
	autoUse: boolean;
	/** Seconds until the soonest monster that beat the player may be tried again (0: none is waiting out) */
	retrySec: number;
	/** The monsters waiting for their turn, first to fight first (derived from the tickets: one that is gone is not listed) */
	queue?: { n: number; type: MonsterType; level: number; lucky?: boolean; winPct?: number }[];
	/** How many the queue can hold */
	queueMax?: number;
	/** Server clock (epoch seconds) of this picture */
	at: number;
	eventNo: number;
	/** Events newer than the `since` the browser sent */
	events: FightEvent[];
	/** The server stopped simulating at its per-request limit: ask again soon */
	behind: boolean;
	/** Seconds until the browser should ask again */
	nextPollSec: number;
	/** No fight is open and the hero is resting before the queue's next monster (it starts by itself once the HP is back above the resume line) */
	resting?: boolean;
	/** Seconds until that rest is over (only while `resting`) */
	restSec?: number;
	/** Why auto-battle is idle although monsters wait: none of them looks winnable (see offline/winChance.ts); a click fights one anyway */
	autoNote?: 'no_winnable' | null;
	/** The potion buffs running at `at` (left out when none) */
	buffs?: ActiveBuff[];
}
