import { bossSourceId, monsterSourceId } from '@/catalog/lootConfig';
import { LIMITS } from '@/config/limits';
import type { BiomeType } from '@/types/game';

// Combat tunables. Every number the fight, the monsters and the loot depend on lives here.
// SERVER-OWNED: the server rolls spawns, places monsters and runs every fight from these numbers; the browser only shows them.

/**
 * Combat tunables. Fights run on the server; the browser only asks for a fight and draws the answer. Everything a fight needs is frozen into a `PlayerProfile` when the fight starts
 * ({@link playerProfile}, built from the last accepted save and the ledger's gear).
 *
 * Where things live: this config (`COMBAT`, `STAT_RULES`), the pure rules in `src/lib/combat.ts`, the engine in `src/lib/offline/fight*.ts`, the win estimate in `src/lib/offline/winChance.ts`,
 * skills in `src/catalog/skills.ts` and `src/lib/skills.ts`. Monsters and their numbers: {@link MONSTERS}. Drops: {@link generateLoot}.
 *
 * @title Combat overview and tunables
 * @category Combat/Overview
 * @order 1
 * @see maxHp, runCombat, estimateWin, MONSTERS
 */
export const COMBAT = {
	baseHp: 85, // max HP = baseHp + vitality-derived hp + gear maxHp (about 100 at game start)
	regenPerSec: 1, // HP per second while no fight is open
	maxDodge: 40, // % cap on the gear's Dodge, so a monster's hit can never be avoided every time
	knockoutHpFraction: 0.3, // HP restored (as a share of max) after a knockout
	armorK: 40, // raw mitigation = armor / (armor + armorK); armorReduction() in lib/combat.ts then bends it past armorSoftCap
	// Past this share of damage taken away every further armor point is worth only `armorSoftSlope` of what it was, so armor
	// tops out at softCap + (1 - softCap) x softSlope = 75 % and the rest of the survival has to come from HP, regen, dodge and Stun.
	armorSoftCap: 0.5,
	armorSoftSlope: 0.5,
	maxItemDamage: 200, // sanity ceiling for one item's damage (tests/loot/items.test.ts); fights are balanced by tests/combat/fightBalance.test.ts, not by a cap
	// Fights run on the server in fixed ticks: the player swings at the weapon's attack speed, a monster at its own. Nobody clicks to hit: a click on a monster only starts the fight.
	tickSec: 0.1, // the server's fight step
	maxCatchUpSec: 120, // one request runs a fight forward by at most this long (a longer silence is simulated by the next request)
	maxFightSec: 180, // a boss fight is also called off after this long, whatever its own clock says (the boss stays, no reward); every boss clock is shorter
	maxRegularFightSec: 600, // a regular monster has NO time limit; this is only a guard against a stalemate (hero regeneration cancelling the monster's damage), after which the fight is called off
	poll: {
		fightSec: 2, // a fight the server could not run to its end (it is `behind`) is asked about this often with the panel open...
		minimizedSec: 8, // ...the minimized icon (or a hidden tab) this often
		afterEndSec: 0.4, // a fight the server ran to its end (`CombatView.plan`) is asked about this long after the end it projected
	},
	// What the server does for a player in a fight, and when it starts one. Fixed on purpose: players only switch auto-battle and auto-use on or off.
	auto: {
		minRebirths: 1, // auto-battle is locked until the player has rebirthed this many times (clicking a monster to fight it never is)
		useMinRebirths: 1, // auto-use (potions and skills) is locked the same way: it does nothing and is not shown before this many rebirths
		resumeHpPct: 80, // auto-battle only starts a fight with HP at this share of max or more (after a knockout it rests up to it)
		pauseAfterDefeats: 3, // auto-battle stays on after a defeat and switches itself off after this many defeats in a row (one win resets the count)
		safeWinChance: 0.8, // the Next strip calls a monster Safe from this win chance up, Risky from minWinChance up, Unlikely below it
		minWinChance: 0.5, // ...and only against a monster it expects to beat at least as often as lose to (offline/winChance.ts); a click on a monster fights it anyway
		engageOrder: 'weakest' as 'weakest' | 'oldest', // which waiting monster is next: the lowest level first (an unbeatable one never blocks the easy ones), or the one that came first
		retryCooldownSec: 300, // a monster that beat you (or ran out the clock) is not tried again for this long...
		bossRetryCooldownSec: 600, // ...a boss for this long
		potionBelowHpPct: 40, // auto-use drinks the best-fitting potion below this share of max HP
		healBelowHpPct: 50, // ...and casts Heal below this share
		stunWhenReady: true, // ...and casts Stun whenever it can
		wardBelowHpPct: 95, // ...and a ward (Jade Spire) below this share, when none is up; the other skills of Skills v2 are cast whenever they are ready and not already working (`autoWants`)
	},
	crit: {
		mult: 2, // a crit deals this many times the damage
		superMult: 5, // a super crit (rolled only when a hit already crit)
		superBase: 5, // % chance for a crit to become a super crit, before gear
		maxCritChance: 75, // % caps, so stacked gear cannot make every hit a crit
		maxSuperChance: 50,
	},
	bagSize: LIMITS.bagSize, // base bag slots; read the current size through limitOf('bagSize', ctx) (Pack Rat and later effects add to it)
	potionCooldownSec: 8, // shared cooldown between potions inside a fight
	potionCooldownMinSec: 4, // ...which a belt's Potion Cooldown can shorten, never below this (-50 %)
	potionBaseSlots: 3, // potion stacks on the hotkey bar (keys 1-3), before a belt's Potion Slots
	potionMaxSlots: 5, // ...and the most the bar ever has (a belt adds up to +2)
	potionPowerMaxPct: 50, // the most a potion's healing can be raised by gear (belt Potion Power)
	victoryToastSec: 15, // how long the result of a fight (the dead monster and its loot) stays in the combat window (hover pauses it)
	// A normal monster grows exponentially up to `fromLevel`, then gently: its stats are tuned to the gear a hero finds in the first runs, and past that the gear
	// grows linearly, so the old curve made rebirth-lifted tundra and later monsters impossible (owner 2026-11-27). `monsterStats` applies it; map monsters and open fights follow because their level and HP are derived.
	softKnee: { fromLevel: 20, hpPerLevel: 1.08, attackPerLevel: 1.03 },
	spawn: {
		firstSec: 120, // first monster this long after the game starts (lib/offline/tickets.ts counts it on the server)
		intervalSec: 600, // then one per this long (chests: 720 s); Luck shortens it like every spawn timer (`spawnIntervalFactor`)
		bossIntervalSec: 5400, // a boss (one at a time) appears this long after the last one left, or after the start: 1.5 h (it was 3 h; from `bossFastFromRebirths` it is `bossFastIntervalSec`)
		bossFastIntervalSec: 3600, // ...and 1 h once the player has done `bossFastFromRebirths` rebirths (owner 2026-11-27)
		bossFastFromRebirths: 3,
		bossShrinkFrom: 5, // after this many rebirths every further one brings the boss sooner (`bossIntervalFor`): the long game meets more bosses
		bossShrinkPerRebirth: 0.93, // ...by this factor a rebirth (1 h at rebirth 5, 50 min at 7, 42 min at 10)
		bossMinIntervalSec: 1800, // ...never below 30 minutes (rebirth 15 on), before Luck
		levelsPerRebirth: 4, // every completed rebirth lifts the spawn window and cap of every monster by this many levels (`rebirthLevelBonus`)
		dangerStep: 8, // a monster that appears this many tiles (Chebyshev) further from the castle spawns one level higher: the frontier is more dangerous than the home land
		powerPushShare: 0.5, // a normal monster spawns this share of the levels a strong player still beats safely above the window (`powerPush`, IDL-433)...
		powerPushMax: 6, // ...at most this many levels above the window and the type's cap
	},
	// What drops (how often, which rarity and item level) is loot config: src/catalog/lootConfig.ts
	// A kill pays seconds of income: gold and XP as `rewardSec` x the rate, hide as that x `hideShare` (hide only comes from the farm, so
	// a rat's pelts are a share of it: they help with the hide the big territories cost, see TILE_RESOURCE_COST)
	// `xpScale`: kills pay this many times the XP their income share gives (2026-11-17: buying tiles pays less XP now, the levels come from fighting)
	rewards: { minGold: 10, minXp: 5, hideShare: 0.6, xpScale: 3 },
};

/**
 * How the five attributes feed combat (read through lib/statBonuses.ts). Every attribute starts at `base`; bonuses count the
 * points ABOVE it, so a new character plays exactly like one with no stat bonuses and every point spent is a real step up.
 */
export const STAT_RULES = {
	base: 5,
	physicalDamagePerStrength: 2, // % damage with physical weapons per point above base
	magicDamagePerIntelligence: 2.4, // % damage with magic weapons: 1.2x the physical rate, so magic is worth going into
	armorPerDexterity: 0.5, // armor added to the gear's per point above base
	armorPerVitality: 0.5,
	armorPerStrength: 0.25,
	critDamagePerPoint: { strength: 1, dexterity: 0.5, charisma: 0.5 }, // % extra on the x2 crit and x5 super crit multipliers
	atkSpeedPerDexterity: 0.25, // % attack speed (fights run on it)
	mana: { base: 20, perIntelligence: 4, regenBase: 0.5, regenPerIntelligence: 0.05 }, // max mana and mana per second
	magicWeaponTypes: ['staff', 'wand'] as readonly string[], // these scale with Intelligence, every other weapon with Strength
	lifeLeechCap: 15, // % of the damage dealt returned as HP: the gear's Life Leech never counts above this
	atkSpeedGearCap: 25, // % more attacks per second that the gear's Attack Speed (rings) never counts above
	critDamageGearCap: 50, // % extra crit damage the gear's Crit Damage never counts above (on top of the attributes', IDL-176)
	armorPenCap: 30, // % of a monster's armor that Armor Penetration never ignores more than
	thornsCap: 25, // % of a monster's hit that Thorns never returns more than
	buildSpeedCap: 15, // % off build timers that the gear's Build Speed never counts above (together with the Dwarf Statue, a legendary and Embers still under the 60 % build time cap)
	farmYieldCap: 25, // % more farm products that the gear's Farm Yield never gives above
	tileDiscountGearCap: 10, // percentage points of tile discount the gear never gives above (the tile discount cap still holds on top)
	bossTimerCapSec: 30, // seconds the gear's Boss Timer never adds above to a boss fight's clock
	healOnKillCap: 8, // % of max HP that Heal on Kill never restores more than per kill
};

/** `boss` monsters get their own spawn timer, a banner in the fight and boss-only drops (the loot source `lootSourceId` names the profile). */
export type MonsterGrade = 'normal' | 'boss';

/** The tiles a monster may stand on. A tile qualifies when its biome is listed and its castle distance lies within the range. */
export interface MonsterSpawnRule {
	/** Allowlist of biomes: a biome that is not listed (water, the castle, anything added later) never gets this monster */
	biomes: readonly BiomeType[];
	minCastleDistance: number;
	maxCastleDistance: number;
	/** For monsters that only come after this many rebirths (biomes and monsters unlocked by rebirth are planned) */
	minRebirths?: number;
}

/**
 * The biomes that have a monster roster today (catalog/monsters.ts): the seven home biomes and the six rebirth biomes (jungle 1, fields 2, orchard 3, blight 4, battlefield 5, lava 6). A monster stands on tiles of its own biome, water included (a coast or lake tile holds
 * a monster like any other owned tile; IDL-58), so there is no shoreline rule. The rebirth biomes only get tiles once `config/biomeStage.ts` turns them on; until then their monsters wait.
 */
type MonsterBiome = 'plains' | 'forest' | 'hills' | 'coast' | 'swamp' | 'lake' | 'tundra' | 'jungle' | 'fields' | 'orchard' | 'blight' | 'battlefield' | 'lava';

export interface RewardPart {
	rewardSec: number;
	cap: number;
}
export interface MonsterReward {
	gold: RewardPart;
	xp: RewardPart;
	/** Per monster level above `refLevel` */
	levelMult: number;
}

/**
 * What makes a boss fight different (all optional; a boss may carry one to three). The numbers are looked up from the monster's definition during the fight, so tuning them is a config edit.
 * The browser shows each one as a chip in the fight panel ({@link describeModifiers}, `src/lib/bossModifiers.ts`).
 *
 * - **Venom**: poison stacks from every landed hit; each stack costs a share of the hero's max HP per second and the hero's regeneration is cut. Ticks in `fightStep`, reported as `poison` events (one per second). No random numbers.
 * - **Sluggish**: the shared potion cooldown of the fight is longer (`potionCooldownAgainst`).
 * - **Enrage**: the boss's attack speed rises a step every few seconds (`monsterStats` with the fight's `elapsedSec`).
 * - **Brutal**: the boss's attack is higher at every level (`monsterStats`).
 *
 * The win estimate (`estimateWin`) counts all four, so auto-battle does not pick fights it would lose to them.
 *
 * @category Monsters/Boss modifiers
 * @order 1
 */
export interface BossModifiers {
	/** **Venom**: every hit that lands adds a poison stack (up to `maxStacks`, the clock refreshed to `durationSec`). Each stack costs `pctPerSec` % of the hero's max HP per second, and the hero's regeneration works at `100 - regenCutPct` % while poisoned. */
	venom?: { pctPerSec: number; durationSec: number; maxStacks: number; regenCutPct: number };
	/** **Sluggish**: the potion cooldown of the fight is multiplied by this. */
	sluggish?: { potionCooldownMult: number };
	/** **Enrage**: every `everySec` seconds of the fight the boss attacks `speedPct` % faster than its base speed, up to `maxSteps` times. */
	enrage?: { everySec: number; speedPct: number; maxSteps: number };
	/** **Brutal**: the boss's attack (and so every hit) is this % higher, at every level. */
	brutal?: { attackPct: number };
}

/**
 * A kind of monster. The numbers are for `refLevel`; other levels follow `scaling`: `exp` multiplies by the `*PerLevel` factors for
 * every level away from `refLevel`, `gear` follows the item level curve (`levelScale`), so a boss keeps pace with the gear that drops
 * at his level. Armor is additive per level. `spawnWindow` says at which levels a new one appears: it starts at `base`, rises
 * `perCastleLevel` per castle level above 1 and spans `spread` levels, never above `cap` (a monster's `cap` is the highest level it
 * can spawn at; it then grows up to `limitOf('monsterGrowthLevels')` more).
 */
export interface MonsterDef {
	grade: MonsterGrade;
	label: string;
	/** A stand-in the real art replaced: it keeps its stats and id (saves, tickets and the Bestiary may name it) but never spawns again (`canSpawnOn`). See {@link RETIRED_MONSTERS}. */
	retired?: true;
	hp: number;
	attack: number;
	/** Reduces the damage of every hit like a player's armor does (armor / (armor + armorK)) */
	armor: number;
	/** % chance that one of its hits is a crit, and the multiplier of that crit */
	critChance: number;
	critMult: number;
	/** % chance that Stun does not work on it (the mana and the cooldown are still spent) */
	stunResist: number;
	/** Attacks per second (the same unit as a weapon's `attackSpeed`) */
	attackSpeed: number;
	/** Where it may appear. Distances are in tiles (Chebyshev) from the castle: a minimum of 2 keeps it off the castle's neighbours. */
	spawn: MonsterSpawnRule;
	/**
	 * What a kill pays (docs/plan/20-monster-families-and-rewards.md section 3): gold and XP are `min(rewardSec x income per second, cap) x levelMult^(level - refLevel)`, then the
	 * player's Luck, Gold Find and Kill Rewards % on top (lib/loot/kill.ts). Early the income is small, so `rewardSec` decides; later the
	 * absolute `cap` does, so a weak monster stops mattering. `cap` is in gold / XP at `refLevel`.
	 */
	reward: MonsterReward;
	refLevel: number;
	scaling: 'exp' | 'gear';
	hpPerLevel: number;
	attackPerLevel: number;
	armorPerLevel: number;
	spawnWindow: { base: number; perCastleLevel: number; spread: number; cap: number };
	/** Key into LOOT_SOURCES: what it drops */
	lootSourceId: string;
	/** Bosses with a clock: the fight is lost when it runs out */
	timeLimitSec?: number;
	/** What sets this boss apart in a fight (poison, a slower potion cooldown, rising attack speed, more attack). Absent: none. */
	modifiers?: BossModifiers;
	taunts?: readonly string[];
}

/**
 * The roster. Three normal monsters and one boss per biome, each biome a step up from the one before (docs/plan/ROADMAP.md, enemy rework):
 * the stats below come from `BIOME_TIER` and a per-monster `build` (tanky, quick, hard-hitting), so the whole ladder is retuned in one place.
 * The first plains monster and the plains boss carry the numbers of the retired rat and Rat King (a level 1 rat's stats, a 1000 HP boss), so fights.md and the sims keep their meaning.
 */
type Tier = {
	hp: number;
	attack: number;
	armor: number;
	rewardSec: number;
	/** Absolute cap of the gold and XP a kill pays at its refLevel (see `MonsterDef.reward`) */
	cap: { gold: number; xp: number };
	/** The levels a new monster appears at (see `MonsterDef.spawnWindow`): a later biome starts higher and ends higher */
	window: MonsterDef['spawnWindow'];
	/** Bosses: the level the numbers are for, the time limit, the HP and the level window */
	boss: {
		hp: number;
		attack: number;
		armor: number;
		refLevel: number;
		cap: { gold: number; xp: number };
		timeLimitSec: number;
		window: MonsterDef['spawnWindow'];
		crit: number;
		stunResist: number;
	};
};

const BIOME_TIER = {
	plains: {
		hp: 100,
		attack: 4,
		armor: 0,
		rewardSec: 90,
		cap: { gold: 300, xp: 42 },
		window: { base: 1, perCastleLevel: 1, spread: 2, cap: 10 }, // castle 1: level 1-3, castle 8 and up: level 8-10
		boss: {
			hp: 1000,
			attack: 11,
			armor: 15,
			refLevel: 15,
			cap: { gold: 600_000, xp: 45_000 },
			timeLimitSec: 75,
			window: { base: 15, perCastleLevel: 0.8, spread: 3, cap: 25 },
			crit: 8,
			stunResist: 20,
		},
	},
	forest: {
		hp: 160,
		attack: 6,
		armor: 1,
		rewardSec: 110,
		cap: { gold: 600, xp: 85 },
		window: { base: 4, perCastleLevel: 1, spread: 2, cap: 14 },
		boss: {
			hp: 1900,
			attack: 16,
			armor: 24,
			refLevel: 20,
			cap: { gold: 600_000, xp: 45_000 },
			timeLimitSec: 80,
			window: { base: 20, perCastleLevel: 0.8, spread: 3, cap: 30 },
			crit: 9,
			stunResist: 25,
		},
	},
	swamp: {
		hp: 220,
		attack: 7,
		armor: 2,
		rewardSec: 135,
		cap: { gold: 1200, xp: 171 },
		window: { base: 8, perCastleLevel: 1, spread: 2, cap: 18 },
		boss: {
			hp: 2800,
			attack: 21,
			armor: 32,
			refLevel: 25,
			cap: { gold: 600_000, xp: 45_000 },
			timeLimitSec: 85,
			window: { base: 25, perCastleLevel: 0.8, spread: 3, cap: 35 },
			crit: 10,
			stunResist: 30,
		},
	},
	// the hardest land: its monsters start where the swamp's end, and its boss is out of reach of the best gear there is today
	tundra: {
		hp: 300,
		attack: 8,
		armor: 3,
		rewardSec: 190,
		cap: { gold: 24_000, xp: 342 },
		window: { base: 12, perCastleLevel: 0.5, spread: 2, cap: 20 },
		boss: {
			hp: 7000,
			attack: 36,
			armor: 58,
			refLevel: 30,
			cap: { gold: 1_500_000, xp: 45_000 },
			timeLimitSec: 90,
			window: { base: 30, perCastleLevel: 0.8, spread: 3, cap: 40 },
			crit: 13,
			stunResist: 45,
		},
	},
	// IDL-58 / IDL-201: the water and hills biomes slot in between the first four. Starting values, checked with `npm run monster-ladder` and `kill-sim` (docs/plan/20 section 8).
	// coast: easy, between plains and forest
	coast: {
		hp: 130,
		attack: 5,
		armor: 0,
		rewardSec: 100,
		cap: { gold: 450, xp: 64 },
		window: { base: 2, perCastleLevel: 1, spread: 2, cap: 12 },
		boss: {
			hp: 1400,
			attack: 13,
			armor: 20,
			refLevel: 17,
			cap: { gold: 600_000, xp: 45_000 },
			timeLimitSec: 78,
			window: { base: 17, perCastleLevel: 0.8, spread: 3, cap: 27 },
			crit: 8,
			stunResist: 22,
		},
	},
	// hills: mid, between forest and swamp
	hills: {
		hp: 190,
		attack: 6.5,
		armor: 1.5,
		rewardSec: 120,
		cap: { gold: 800, xp: 114 },
		window: { base: 6, perCastleLevel: 1, spread: 2, cap: 16 },
		boss: {
			hp: 2300,
			attack: 18,
			armor: 28,
			refLevel: 22,
			cap: { gold: 600_000, xp: 45_000 },
			timeLimitSec: 82,
			window: { base: 22, perCastleLevel: 0.8, spread: 3, cap: 32 },
			crit: 9,
			stunResist: 27,
		},
	},
	// lake: mid-hard, between swamp and tundra
	lake: {
		hp: 260,
		attack: 7.5,
		armor: 2.5,
		rewardSec: 160,
		cap: { gold: 12_000, xp: 257 },
		window: { base: 10, perCastleLevel: 1, spread: 2, cap: 19 },
		boss: {
			hp: 4500,
			attack: 27,
			armor: 45,
			refLevel: 27,
			cap: { gold: 1_000_000, xp: 45_000 },
			timeLimitSec: 88,
			window: { base: 27, perCastleLevel: 0.8, spread: 3, cap: 37 },
			crit: 11,
			stunResist: 37,
		},
	},
	// jungle (rebirth 1, IDL-107): after the tundra, for a player who has rebirthed once and brings better gear
	jungle: {
		hp: 340,
		attack: 9,
		armor: 4,
		rewardSec: 210,
		cap: { gold: 36_000, xp: 430 },
		window: { base: 16, perCastleLevel: 0.8, spread: 2, cap: 37 },
		boss: {
			hp: 9000,
			attack: 40,
			armor: 64,
			refLevel: 32,
			cap: { gold: 4_000_000, xp: 45_000 },
			timeLimitSec: 100,
			window: { base: 38, perCastleLevel: 0.8, spread: 3, cap: 58 },
			crit: 14,
			stunResist: 50,
		},
	},
	// fields (rebirth 2): each rebirth biome is a step above the one before, normals and boss alike
	fields: {
		hp: 400,
		attack: 10.5,
		armor: 5,
		rewardSec: 250,
		cap: { gold: 50_000, xp: 560 },
		window: { base: 20, perCastleLevel: 0.8, spread: 2, cap: 42 },
		boss: {
			hp: 12_500,
			attack: 52,
			armor: 80,
			refLevel: 37,
			cap: { gold: 5_000_000, xp: 45_000 },
			timeLimitSec: 105,
			window: { base: 46, perCastleLevel: 0.8, spread: 3, cap: 66 },
			crit: 15,
			stunResist: 55,
		},
	},
	// orchard (rebirth 3)
	orchard: {
		hp: 470,
		attack: 12,
		armor: 6,
		rewardSec: 290,
		cap: { gold: 65_000, xp: 720 },
		window: { base: 24, perCastleLevel: 0.8, spread: 2, cap: 46 },
		boss: {
			hp: 16_500,
			attack: 64,
			armor: 98,
			refLevel: 42,
			cap: { gold: 6_500_000, xp: 45_000 },
			timeLimitSec: 110,
			window: { base: 54, perCastleLevel: 0.8, spread: 3, cap: 74 },
			crit: 16,
			stunResist: 60,
		},
	},
	// blight (rebirth 4)
	blight: {
		hp: 550,
		attack: 13.5,
		armor: 7.5,
		rewardSec: 330,
		cap: { gold: 80_000, xp: 900 },
		window: { base: 28, perCastleLevel: 0.8, spread: 2, cap: 50 },
		boss: {
			hp: 21_500,
			attack: 78,
			armor: 118,
			refLevel: 47,
			cap: { gold: 8_000_000, xp: 45_000 },
			timeLimitSec: 115,
			window: { base: 60, perCastleLevel: 0.8, spread: 3, cap: 82 },
			crit: 17,
			stunResist: 65,
		},
	},
	// battlefield (rebirth 5): the land before the Lava Fields (rebirth 6, which brings its own boss). Measured with the rebirth-5 hero of `docs/generated/monster-ladder.md` (`REBIRTH_HEROES`, 2026-12-06):
	// the normals are as quick to farm as the Blight ones that hero also meets (HP 400, below the Blight's 550, because they stand 4 levels higher and HP grows 22 % a level), and the Cinder Warlord takes the steady hero a few tries and the strong one wins most fights.
	// His window starts lower than the Eyed Maw's on purpose: every rebirth lifts every window by `levelsPerRebirth`, so at rebirth 5 he stands at level 73, where that hero can reach him (he was 50M HP and unbeatable until 0.9.14).
	battlefield: {
		hp: 400,
		attack: 15,
		armor: 8,
		rewardSec: 380,
		cap: { gold: 100_000, xp: 1150 },
		window: { base: 32, perCastleLevel: 0.8, spread: 2, cap: 54 },
		boss: {
			hp: 24_000,
			attack: 110,
			armor: 140,
			refLevel: 52,
			cap: { gold: 10_000_000, xp: 45_000 },
			timeLimitSec: 120,
			window: { base: 53, perCastleLevel: 0.8, spread: 3, cap: 75 },
			crit: 18,
			stunResist: 70,
		},
	},
	// lava fields (rebirth 6, IDL-371): a step above the Battlefield, tuned like it against the rebirth-6 heroes (`LAVA_HEROES`, `src/lib/fightSim.ts`); kept by `tests/combat/rebirthBoss.test.ts`.
	// Every window is 4 levels above the Battlefield's, and the rebirth lifts it 4 more, so the Magma Tyrant first stands at level 78 (rebirth 6, castle 1).
	lava: {
		hp: 430,
		attack: 16.5,
		armor: 9,
		rewardSec: 420,
		cap: { gold: 125_000, xp: 1400 },
		window: { base: 36, perCastleLevel: 0.8, spread: 2, cap: 58 },
		boss: {
			hp: 40_000,
			attack: 150,
			armor: 160,
			refLevel: 57,
			cap: { gold: 12_500_000, xp: 45_000 },
			timeLimitSec: 125,
			window: { base: 54, perCastleLevel: 0.8, spread: 3, cap: 79 },
			crit: 19,
			stunResist: 75,
		},
	},
} as const satisfies Record<MonsterBiome, Tier>;

/** How a normal monster fights, relative to its biome's tier */
const BUILD = {
	even: { hp: 1, attack: 1, speed: 0.5 }, // a bite every 2 s
	tough: { hp: 1.3, attack: 0.8, speed: 0.4 },
	fierce: { hp: 0.8, attack: 1.25, speed: 0.6 },
	// a real challenge: it needs gear collected first (more of it is coming); armor 8 (the biome's own armor comes on top)
	elite: { hp: 2, attack: 1.5, speed: 0.45, armor: 8 },
	// the roster v2 archetypes (IDL-360), relative to the biome's tier like the builds above: a glass cannon (HP 0.56x, damage 1.57x), an armored wall (HP 1.63x, damage 0.92x, armor 2x the biome's + 3) and a brute (HP 2.8x, damage 1.14x, armor 2x + 4)
	glass: { hp: 0.56, attack: 1.57, speed: 0.6 },
	armored: { hp: 1.63, attack: 0.92, speed: 0.4, armorX: 2, armor: 3 },
	brute: { hp: 2.8, attack: 1.14, speed: 0.45, armorX: 2, armor: 4 },
} as const;

const normal = (biome: keyof typeof BIOME_TIER, label: string, build: keyof typeof BUILD, minRebirths?: number): MonsterDef => {
	const tier = BIOME_TIER[biome];
	const b = BUILD[build];
	return {
		grade: 'normal',
		label,
		hp: Math.round(tier.hp * b.hp),
		attack: Math.round(tier.attack * b.attack * 10) / 10,
		armor: tier.armor * ('armorX' in b ? b.armorX : 1) + ('armor' in b ? b.armor : 0),
		critChance: 0,
		critMult: 1.5,
		stunResist: 0,
		attackSpeed: b.speed,
		spawn: { biomes: [biome], minCastleDistance: 2, maxCastleDistance: NORMAL_MAX_DISTANCE, ...(minRebirths ? { minRebirths } : {}) },
		reward: { gold: { rewardSec: tier.rewardSec, cap: tier.cap.gold }, xp: { rewardSec: tier.rewardSec, cap: tier.cap.xp }, levelMult: 1.08 },
		refLevel: 1,
		scaling: 'exp',
		hpPerLevel: Math.sqrt(1.5), // the old 1.5 per tier (a tier was two levels), so a level 9 plains monster has 506 HP
		attackPerLevel: Math.sqrt(1.25), // the old 1.25 per tier
		armorPerLevel: 0.5,
		spawnWindow: tier.window,
		lootSourceId: monsterSourceId(biome),
	};
};

/** The farthest a normal monster can stand from the castle (owner 2026-11-27: 2 to 40 tiles, an even spread, so the rebirth biomes that start 10 to 22 tiles out finally hold normal monsters too; it was 9) */
export const NORMAL_MAX_DISTANCE = 40;

/**
 * The boss band (IDL-222, owner decision 2026-11-09): a boss only stands 8 or more tiles from the castle (the owner first picked 10, then lowered it to 8 after testing), just past the outskirts' start (7), and the band is open-ended (`BOSS_MAX_DISTANCE` is only a number larger than any map). Normal monsters stand 2 to 40 tiles out (`NORMAL_MAX_DISTANCE`), so a normal monster and a boss may stand in the same band (never on the same tile: one monster per tile).
 *
 * @category Monsters/Spawning
 * @order 7
 * @formula
 * boss tile: BOSS_MIN_DISTANCE (8) <= castle distance <= BOSS_MAX_DISTANCE; normal monster tile: 2 <= castle distance <= 40 (`NORMAL_MAX_DISTANCE`)
 */
export const BOSS_MIN_DISTANCE = 8;
export const BOSS_MAX_DISTANCE = 999;

/** A boss always has a clock and taunts (the type says so, so a caller need not check) */
const boss = (
	biome: keyof typeof BIOME_TIER,
	label: string,
	taunts: readonly string[],
	minRebirths?: number,
): MonsterDef & { timeLimitSec: number; taunts: readonly string[] } => {
	const b = BIOME_TIER[biome].boss;
	return {
		grade: 'boss',
		label,
		hp: b.hp, // behind armor (about a quarter of every hit is lost) and a clock: see docs/generated/fight-sim.md
		attack: b.attack,
		armor: b.armor,
		critChance: b.crit,
		critMult: 1.5,
		stunResist: b.stunResist,
		attackSpeed: 1 / 3, // one hit every 3 s; armor decides how many hits you survive, potions fill the gap
		spawn: { biomes: [biome], minCastleDistance: BOSS_MIN_DISTANCE, maxCastleDistance: BOSS_MAX_DISTANCE, ...(minRebirths ? { minRebirths } : {}) },
		reward: { gold: { rewardSec: 3600, cap: b.cap.gold }, xp: { rewardSec: 3600, cap: b.cap.xp }, levelMult: 1.03 },
		refLevel: b.refLevel,
		scaling: 'gear',
		hpPerLevel: 1,
		attackPerLevel: 1,
		armorPerLevel: 0.5,
		spawnWindow: b.window,
		lootSourceId: bossSourceId(biome),
		timeLimitSec: b.timeLimitSec,
		taunts,
	};
};

/** The same boss with modifiers (kept apart from {@link boss} so the factory keeps its shape). */
const withModifiers = <T extends MonsterDef>(def: T, modifiers: BossModifiers): T & { modifiers: BossModifiers } => ({ ...def, modifiers });

/**
 * Monsters that no longer appear: the stand-ins the real art replaced (2026-11-18). They stay in `MONSTERS` because a save, a ticket or the Bestiary may still name them (ids are append-only), but nothing ever places one.
 * They keep their own biome and numbers, and carry `retired: true`, which `canSpawnOn` refuses. `catalog/monsters.ts` lists them as not enabled.
 */
export const RETIRED_MONSTERS: ReadonlySet<string> = new Set([
	'graniteRam',
	'caveGoblinMiner',
	'boulderBeetle',
	'bossHillGiant',
	'pikeLurker',
	'bossHardwoodColossus',
	'garbageOgre',
	// the magma stand-ins (2026-11-18): the knight's picture was the Cinder Warlord's, the crab is replaced by new hills art
	'magmaKnight',
	'magmaCrab',
	// the Blighted Husk's picture was the Toxic Zombie's: it waits for its own art
	'blightedHusk',
]);
const retire = <T extends MonsterDef>(def: T): T & { retired: true } => ({ ...def, retired: true });

/** What a ticket or a monster without a (valid) type becomes: tickets written before monster types existed carry no type. */
export const FALLBACK_MONSTER = 'thistleBoar' as const;
export const FALLBACK_BOSS = 'bossGreatAuroch' as const;

/**
 * The roster: 78 monsters in thirteen biomes that can appear, five normal ones and a boss each (IDL-360: a glass cannon and an armored wall or a brute were added to every biome), plus seven retired stand-ins and duplicates that never do (`RETIRED_MONSTERS`): plains, forest, swamp and tundra, since IDL-201 hills, coast and lake, and the six rebirth biomes (each only after its rebirth, the jungle after the first, the Lava Fields after the sixth). A monster may only stand on a biome in its `spawn.biomes`, which is its own biome, water included (an owned coast or lake tile holds a monster like any other). The rebirth biomes only get tiles once `config/biomeStage.ts` turns them on; until then their monsters wait.
 * Stats are at level 1 (bosses at their `refLevel`), straight from {@link monsterStats}; speed is attacks per second; the spawn window shows castle level 1 to castle level 10.
 *
 * - Builds (`BUILD`): even x1 HP x1 attack, speed 0.5; tough x1.3 HP x0.8 attack, 0.4; fierce x0.8 HP x1.25 attack, 0.6; elite x2 HP x1.5 attack, 0.45, +8 armor.
 * - Normal monsters never crit (`critChance` 0, `critMult` 1.5, no Stun resistance). Bosses, plains / coast / forest / hills / swamp / lake / tundra / jungle: crit 8 / 8 / 9 / 9 / 10 / 11 / 13 / 14 %, Stun resistance 20 / 22 / 25 / 27 / 30 / 37 / 45 / 50 %, time limit 75 / 78 / 80 / 82 / 85 / 88 / 90 / 100 s, one hit every 3 s (`BIOME_TIER`).
 * - Tier numbers per biome (`BIOME_TIER`), HP / attack: plains 100 / 4; coast 130 / 5; forest 160 / 6; hills 190 / 6.5; swamp 220 / 7; lake 260 / 7.5; tundra 300 / 8; jungle 340 / 9.
 * - The ladder against gear: `docs/generated/monster-ladder.md`.
 * - The Battlefield (rebirth 5) and its boss, the Cinder Warlord, are tuned against the rebirth-5 heroes (`REBIRTH_HEROES`, `src/lib/fightSim.ts`): the steady hero beats the Warlord within a few tries at the level he first appears at (73 after five rebirths) and the strong one wins most fights; the normals are won every time. Kept by `tests/combat/rebirthBoss.test.ts`; the table is the ladder's "Rebirth 5" section.
 * - The Lava Fields (rebirth 6, IDL-371) and the Magma Tyrant are tuned the same way against the rebirth-6 heroes (`LAVA_HEROES`): the steady hero beats the Tyrant in about half his fights at the level he first appears at (78 after six rebirths), the strong one wins every one. Its burn is a venom (stacks from each landed hit), and it speeds up as the fight goes on.
 *
 * @category Monsters/Roster
 * @order 1
 */
export const MONSTERS = {
	// plains
	thistleBoar: normal('plains', 'Thistle Boar', 'even'),
	burrowBadger: normal('plains', 'Burrow Badger', 'tough'),
	dustStrider: normal('plains', 'Dust Strider', 'fierce'),
	gravelQuail: normal('plains', 'Gravel Quail', 'glass'),
	stonehornBison: normal('plains', 'Stonehorn Bison', 'armored'),
	bossGreatAuroch: boss('plains', 'The Great Auroch', ['The Auroch stamps the ground.', 'Come back when you are stronger!', 'The herd is not impressed.']),
	// forest
	mossbackWolf: normal('forest', 'Mossback Wolf', 'fierce'),
	brambleImp: normal('forest', 'Bramble Imp', 'even'),
	rotcapStag: normal('forest', 'Rotcap Stag', 'tough'),
	emberSquirrel: normal('forest', 'Ember Squirrel', 'glass'),
	pineconeWarden: normal('forest', 'Pinecone Warden', 'armored'),
	bossElderStag: withModifiers(boss('forest', 'The Elder Stag', ['The Elder Stag lowers its antlers.', 'The forest remembers every trespasser.']), {
		enrage: { everySec: 15, speedPct: 12, maxSteps: 5 },
	}),
	// swamp
	garbageOgre: retire(normal('swamp', 'Garbage Ogre', 'tough')),
	toxicZombie: normal('swamp', 'Toxic Zombie', 'tough'),
	dumpback: normal('swamp', 'Dumpback', 'even'),
	rotHeron: normal('swamp', 'Rot Heron', 'fierce'),
	scrapGolem: normal('swamp', 'Scrap Golem', 'tough'),
	bogfireWisp: normal('swamp', 'Sludge Cyclops', 'glass'),
	bossMireMatriarch: withModifiers(boss('swamp', 'The Mire Matriarch', ['The Matriarch gurgles with laughter.', 'The mire swallows the proud.']), {
		venom: { pctPerSec: 0.4, durationSec: 8, maxStacks: 5, regenCutPct: 50 },
	}),
	// tundra
	frostHare: normal('tundra', 'Frost Hare', 'fierce'),
	icetuskCalf: normal('tundra', 'Icetusk Calf', 'tough'),
	rimeWraith: normal('tundra', 'Rime Wraith', 'elite'),
	frostMoth: normal('tundra', 'Frost Moth', 'even'),
	glacierYeti: normal('tundra', 'Glacier Yeti', 'brute'),
	bossWinterWyrm: withModifiers(boss('tundra', 'The Winter Wyrm', ['The Wyrm exhales a cold breath.', 'Winter outlasts everyone.']), {
		sluggish: { potionCooldownMult: 1.5 },
	}),
	// hills (IDL-201; the first three and the giant were stand-ins, now retired: see `RETIRED_MONSTERS`)
	graniteRam: retire(normal('hills', 'Granite Ram', 'fierce')),
	caveGoblinMiner: retire(normal('hills', 'Cave Goblin Miner', 'even')),
	boulderBeetle: retire(normal('hills', 'Boulder Beetle', 'tough')),
	bossHillGiant: retire(boss('hills', 'The Hill Giant', ['The Giant lifts a boulder.', 'The hills are his, and so is the road.'])),
	magmaKnight: retire(normal('hills', 'Magma Knight', 'fierce')),
	magmaCrab: retire(normal('hills', 'Magma Crab', 'tough')),
	mawhornBrute: normal('hills', 'Mawhorn Brute', 'even'),
	quarryDrake: normal('hills', 'Quarry Drake', 'glass'),
	cairnSentinel: normal('hills', 'Cairn Sentinel', 'armored'),
	quarryRatKnight: normal('hills', 'Quarry Rat Knight', 'tough'),
	highlandGnoll: normal('hills', 'Highland Gnoll', 'even'),
	bossIronhorn: withModifiers(
		boss('hills', 'The Ironhorn', [
			'The Ironhorn lowers its plated head and steam hisses from its joints.',
			'The dwarves built it to guard the pass. Nobody told it they left.',
			'Turn back, or be ground into the road.',
		]),
		{ brutal: { attackPct: 25 } },
	),
	// coast
	wreckCrab: normal('coast', 'Wreck Crab', 'tough'),
	netGull: normal('coast', 'Net Gull', 'fierce'),
	drownedSailor: normal('coast', 'Drowned Sailor', 'even'),
	tideglassJelly: normal('coast', 'Tideglass Jelly', 'glass'),
	barnacleBrute: normal('coast', 'Barnacle Brute', 'armored'),
	bossReefLeviathan: withModifiers(boss('coast', 'The Reef Leviathan', ['The Leviathan rises out of the surf.', 'The tide takes everything in the end.']), {
		brutal: { attackPct: 30 },
	}),
	// lake
	mossSnapper: normal('lake', 'Moss Snapper', 'tough'),
	reedNymph: normal('lake', 'Reed Nymph', 'even'),
	pikeLurker: retire(normal('lake', 'Pike Lurker', 'fierce')),
	tidepoolGolem: normal('lake', 'Tidepool Golem', 'tough'),
	siltEel: normal('lake', 'Silt Eel', 'glass'),
	lilypadWarden: normal('lake', 'Lilypad Warden', 'armored'),
	bossLakeHydra: withModifiers(boss('lake', 'The Lake Hydra', ['Heads hiss from the reeds.', 'Cut one down and two more watch you.']), {
		venom: { pctPerSec: 0.15, durationSec: 8, maxStacks: 4, regenCutPct: 25 },
	}),
	// jungle: only after the first rebirth, like the biome itself (`BIOME_RULES.unlockAfterRebirths`)
	skullVine: normal('jungle', 'Skull Vine', 'even', 1),
	eyeHorror: normal('jungle', 'Eye Horror', 'fierce', 1),
	zombieTriceratops: normal('jungle', 'Zombie Triceratops', 'tough', 1),
	vinewhipPanther: normal('jungle', 'Vinewhip Panther', 'glass', 1),
	mossbackIdol: normal('jungle', 'Mossback Idol', 'armored', 1),
	bossHardwoodColossus: retire(
		boss('jungle', 'The Hardwood Colossus', ['The Colossus groans as it straightens.', 'The jungle has been growing a long time.'], 1),
	),
	bossBrainstorm: withModifiers(
		boss(
			'jungle',
			'The Brainstorm',
			['Spores drift from the cap and the air begins to hum.', 'Every thought you have was already thought here.', 'The jungle thinks. You are in the way.'],
			1,
		),
		{ venom: { pctPerSec: 0.3, durationSec: 8, maxStacks: 4, regenCutPct: 40 }, sluggish: { potionCooldownMult: 1.3 } },
	),
	// fields (rebirth 2)
	barnGargoyle: normal('fields', 'Barn Gargoyle', 'fierce', 2),
	bucketKnight: normal('fields', 'Bucket Knight', 'tough', 2),
	hedgeBandit: normal('fields', 'Hedge Bandit', 'even', 2),
	crowMarshal: normal('fields', 'Crow Marshal', 'glass', 2),
	millstoneGolem: normal('fields', 'Millstone Golem', 'armored', 2),
	bossHarvestMatron: withModifiers(boss('fields', 'The Harvest Matron', ['The Matron ruffles her scarf and clucks.', 'Every egg in the valley is hers.'], 2), {
		enrage: { everySec: 15, speedPct: 10, maxSteps: 5 },
	}),
	// orchard (rebirth 3)
	greenscaleWarden: normal('orchard', 'Greenscale Warden', 'tough', 3),
	blossomRonin: normal('orchard', 'Blossom Ronin', 'fierce', 3),
	grayGleaner: normal('orchard', 'Gray Gleaner', 'even', 3),
	mushroomWizard: normal('orchard', 'Mushroom Wizard', 'glass', 3),
	rootboundGardener: normal('orchard', 'Rootbound Gardener', 'armored', 3),
	bossBlossomReaper: withModifiers(
		boss('orchard', 'The Blossom Reaper', ['The Reaper lifts a scythe of blue fire.', 'Every blossom falls in its own time.'], 3),
		{
			brutal: { attackPct: 20 },
			enrage: { everySec: 20, speedPct: 10, maxSteps: 4 },
		},
	),
	// blight (rebirth 4)
	gasketGoblin: normal('blight', 'Gasket Goblin', 'even', 4),
	blightedHusk: retire(normal('blight', 'Blighted Husk', 'tough', 4)),
	mothwingHexer: normal('blight', 'Mothwing Hexer', 'fierce', 4),
	gloomCerberus: normal('blight', 'Gloom Cerberus', 'elite', 4),
	sporebackOgre: normal('blight', 'Sporeback Ogre', 'brute', 4),
	sporeHound: normal('blight', 'Spore Hound', 'fierce', 4),
	bossEyedMaw: withModifiers(boss('blight', 'The Eyed Maw', ['A dozen eyes open at once.', 'The Blight does not hate you. It only hungers.'], 4), {
		venom: { pctPerSec: 0.4, durationSec: 8, maxStacks: 5, regenCutPct: 50 },
		sluggish: { potionCooldownMult: 1.3 },
	}),
	// battlefield (rebirth 5)
	boneCleaver: normal('battlefield', 'Bone Cleaver', 'even', 5),
	frostguardKnight: normal('battlefield', 'Frostguard Knight', 'tough', 5),
	gildedChampion: normal('battlefield', 'Gilded Champion', 'fierce', 5),
	bannerWraith: normal('battlefield', 'Banner Wraith', 'glass', 5),
	frostFlameKnight: normal('battlefield', 'Frost-Flame Knight', 'armored', 5),
	bossCinderWarlord: withModifiers(
		boss('battlefield', 'The Cinder Warlord', ['The Warlord drags his cleaver through the ash.', 'Kneel, or be the next to fall on this field.'], 5),
		{ brutal: { attackPct: 40 }, enrage: { everySec: 15, speedPct: 15, maxSteps: 4 } },
	),
	// lava fields (rebirth 6, IDL-371)
	ashWraith: normal('lava', 'Ash Wraith', 'even', 6),
	cinderHound: normal('lava', 'Cinder Hound', 'fierce', 6),
	magmaOoze: normal('lava', 'Magma Ooze', 'glass', 6),
	moltenGolem: normal('lava', 'Molten Golem', 'armored', 6),
	obsidianBrute: normal('lava', 'Obsidian Brute', 'tough', 6),
	bossMagmaTyrant: withModifiers(
		boss('lava', 'The Magma Tyrant', ['The ground splits and the Tyrant rises through it.', 'You built your border on my back.', 'Burn, little king.'], 6),
		// its burn works like venom: every hit leaves a burning stack
		{ venom: { pctPerSec: 0.4, durationSec: 6, maxStacks: 4, regenCutPct: 40 }, enrage: { everySec: 15, speedPct: 12, maxSteps: 4 } },
	),
} as const satisfies Record<string, MonsterDef>;
