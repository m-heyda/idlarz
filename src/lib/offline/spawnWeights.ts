import { COMBAT } from '@/config/combatConfig';
import { STRENGTH_CLASSES, type DistanceBand, type StrengthClass } from '@/config/distanceBands';
import { bandOf, castleDistance } from '@/lib/distance';
import { dangerBonus, monsterDef, rebirthLevelBonus, spawnLevelRange } from '@/lib/monsters';
import { limitOf } from '@/lib/limits';
import { estimateWin } from '@/lib/offline/winChance';
import type { PlayerProfile } from '@/lib/offline/fightTypes';
import type { MonsterType } from '@/types/game';

// How beatable a monster is for the player decides how often the server picks it for a new spawn (docs/plan/20-monster-families-and-rewards.md section 8, "relevance"): a new
// player on land of four biomes should meet mostly monsters worth fighting, with the scary ones still on the horizon. Pure maths on the
// frozen PlayerProfile; no random numbers, so a ticket places the same way for the same profile.

/** Win chance range that is worth a fight: full weight inside it. Below it a monster fades to `HOPELESS_WEIGHT`, above it to `TRIVIAL_WEIGHT`. */
export const WORTH_FIGHTING = { from: 0.4, to: 0.95 } as const;
/** Chance at (and below) which a monster has the lowest weight. */
const HOPELESS_AT = 0.05;
/** Never gone: a monster the player cannot beat still appears now and then (docs/plan/20-monster-families-and-rewards.md section 8). */
export const HOPELESS_WEIGHT = 0.1;
/** A monster that is no challenge any more is not rare, only a little less common. */
export const TRIVIAL_WEIGHT = 0.75;

/** The weight of a monster the player wins against with this chance (0-1). */
export const spawnWeight = (winChance: number): number => {
	const chance = Number.isFinite(winChance) ? Math.min(1, Math.max(0, winChance)) : 0;
	if (chance >= WORTH_FIGHTING.to) return 1 - ((1 - TRIVIAL_WEIGHT) * (chance - WORTH_FIGHTING.to)) / (1 - WORTH_FIGHTING.to);
	if (chance >= WORTH_FIGHTING.from) return 1;
	if (chance <= HOPELESS_AT) return HOPELESS_WEIGHT;
	return HOPELESS_WEIGHT + ((1 - HOPELESS_WEIGHT) * (chance - HOPELESS_AT)) / (WORTH_FIGHTING.from - HOPELESS_AT);
};

/** The chance the player beats a monster of this type at this level, starting from full HP and with no potions. */
export const winChanceAt = (profile: PlayerProfile, type: MonsterType, level: number): number => estimateWin(profile, profile.maxHp, type, level).chance;

/** The level the weights judge a type by: the middle of the window it appears in at this castle level. */
export const expectedSpawnLevel = (type: MonsterType, castleLevel: number, rebirths = 0): number => {
	const { min, max } = spawnLevelRange(type, castleLevel, rebirths);
	return Math.round((min + max) / 2);
};

/**
 * Weight of each type for this player and castle level, in the order given.
 *
 * Which type spawns. Each type is weighted by the player's win chance against it ({@link estimateWin}) at the middle of its spawn window: full weight (1) for 40-95%, falling to 0.75 for a trivial monster (chance 1)
 * and to 0.1 for a hopeless one (chance <= 5%); equal weights give the plain uniform pick. The spawn level is capped at the highest level the player still beats (never below the window's bottom) and so is its growth (`growCap`),
 * for new spawns only. Bosses follow the same rules (IDL-222): among the boss types that have a free tile the pick is weighted and the level capped ({@link placeTickets}). A new **normal** monster is picked by the band tables instead ({@link spawnCells}: the same relevance, worked out per distance band, times the band's weak : mid : strong weight); this plain per-type weight stays for bosses. Measured: `docs/generated/spawn-mix.md`.
 *
 * @category Monsters/Spawning
 * @order 3
 */
export const typeWeights = (profile: PlayerProfile, types: readonly MonsterType[], castleLevel: number, rebirths = 0): number[] =>
	types.map((type) => spawnWeight(winChanceAt(profile, type, expectedSpawnLevel(type, castleLevel, rebirths))));

/**
 * Picks an index with probability proportional to its weight, from one roll in [0, 1). When all the weights are equal it is the plain
 * uniform pick `floor(roll * n)` (so a player to whom every type looks the same gets the map they always got).
 */
export const pickWeighted = (weights: readonly number[], roll: number): number => {
	const n = weights.length;
	if (weights.every((w) => w === weights[0])) return Math.floor(roll * n) % n;
	const total = weights.reduce((sum, w) => sum + w, 0);
	let left = roll * total;
	for (let i = 0; i < n; i++) {
		left -= weights[i];
		if (left < 0) return i;
	}
	return n - 1;
};

/** The highest level of this type the player still beats at least `chance` of the time (default `COMBAT.auto.minWinChance`, as often as not), or `from - 1` when not even `from`. */
const beatableLevel = (profile: PlayerProfile, type: MonsterType, from: number, to: number, chance: number = COMBAT.auto.minWinChance): number => {
	let best = from - 1;
	for (let level = from; level <= to; level++) {
		if (winChanceAt(profile, type, level) < chance) break;
		best = level;
	}
	return best;
};

/** Highest spawn level worth rolling for a player: the highest the player beats, `Infinity` when the whole window is beatable. */
export const spawnLevelCap = (profile: PlayerProfile, type: MonsterType, castleLevel: number, rebirths = 0): number => {
	const { min, max } = spawnLevelRange(type, castleLevel, rebirths);
	const best = beatableLevel(profile, type, min, max);
	return best >= max ? Infinity : best;
};

/**
 * Monsters follow player power (IDL-433): how many levels a new normal monster of this type spawns above its usual window for a player far stronger than that window.
 * The surplus is how many levels above the window's top at that distance (`spawnLevelRange` max plus `distanceBonus`, the danger levels of the tile) the player still wins safely (`COMBAT.auto.safeWinChance`); the push is a share of it
 * (`COMBAT.spawn.powerPushShare`), at most `COMBAT.spawn.powerPushMax` levels, so the monster stays well inside what the player beats safely. 0 for anyone the window
 * still challenges. Bosses keep their window (they come sooner instead, `bossIntervalFor`). The server passes it to `rollSpawnLevel`, which lifts the type's cap by the same amount.
 *
 * @category Monsters/Level scaling
 * @order 6
 * @formula
 * top     = window max + the tile's danger levels
 * surplus = (highest level won at >= 80 %, searched up to top + max / share) - top
 * push    = min(powerPushMax, floor(surplus x powerPushShare))
 */
export const powerPush = (profile: PlayerProfile, type: MonsterType, castleLevel: number, rebirths = 0, distanceBonus = 0): number => {
	const { powerPushShare: share, powerPushMax: most } = COMBAT.spawn;
	const max = spawnLevelRange(type, castleLevel, rebirths).max + Math.max(0, distanceBonus);
	const top = max + Math.ceil(most / share);
	const surplus = beatableLevel(profile, type, max + 1, top, COMBAT.auto.safeWinChance) - max;
	return Math.max(0, Math.min(most, Math.floor(surplus * share)));
};

/**
 * How many levels a monster that appeared at `spawnLevel` may grow before it outgrows the player (it still has the full growth limit when the
 * player would beat it at every level it can reach). `undefined`: no cap.
 */
export const growthCap = (profile: PlayerProfile, type: MonsterType, spawnLevel: number): number | undefined => {
	const top = spawnLevel + limitOf('monsterGrowthLevels', {});
	const best = beatableLevel(profile, type, spawnLevel, top);
	return best >= top ? undefined : Math.max(0, best - spawnLevel);
};

/** A short fingerprint of how strong the player is, in coarse steps: a different one means the weights may differ, so the map is looked at again. */
export const powerKey = (profile: PlayerProfile): string => {
	const step = (value: number) => Math.round(Math.log(Math.max(1, value)) * 6);
	return `${step(profile.hit * profile.attacksPerSec)}.${step(profile.maxHp)}.${step(1 + profile.armor)}`;
};

/**
 * A monster type's strength class, from where its biome starts on the level ladder (`MonsterDef.spawnWindow.base`, thresholds `STRENGTH_CLASSES`): weak up to 6, mid up to 16, strong above. The band tables weight the classes ({@link spawnCells}).
 *
 * @category Monsters/Spawning
 * @order 8
 */
export const strengthOf = (type: MonsterType): StrengthClass => {
	const base = monsterDef(type).spawnWindow.base;
	return base <= STRENGTH_CLASSES.weakMaxBase ? 'weak' : base <= STRENGTH_CLASSES.midMaxBase ? 'mid' : 'strong';
};

/** The level a monster of this type is expected to appear at `distance` tiles out: the middle of its window plus the danger bonus and the band's offset, never above its cap (the same terms as `rollSpawnLevel`). */
export const expectedLevelAt = (type: MonsterType, castleLevel: number, rebirths: number, distance: number): number => {
	const { min, max } = spawnLevelRange(type, castleLevel, rebirths);
	const cap = monsterDef(type).spawnWindow.cap + rebirthLevelBonus(rebirths);
	return Math.min(cap, Math.round((min + max) / 2) + dangerBonus(distance) + bandOf(distance).dangerOffset);
};

/** The free tiles of one type inside one distance band, and how likely a new monster of that type is to take one of them. */
export interface SpawnCell {
	band: DistanceBand;
	spots: { x: number; y: number }[];
	weight: number;
}

/**
 * The spawn table of one type on one map: its free tiles split by distance band, each band weighted by the share of the tiles in it, the band's weight for the type's strength class (`DistanceBand.tierWeights`, weak : mid : strong) and the relevance of the
 * type at the level it appears at there ({@link spawnWeight} of the hero's win chance, floor 0.1), so an outgrown family fades band by band and is never gone. A type's weight is the sum of its cells; a band picks among a type's cells by theirs. Nearest band first.
 *
 * @category Monsters/Spawning
 * @order 9
 * @formula
 * cell weight = (tiles of the type in the band / all its free tiles) x band weight of its strength class x relevance(win chance at the band's expected level)
 */
export const spawnCells = (
	profile: PlayerProfile,
	type: MonsterType,
	spots: readonly { x: number; y: number }[],
	castleLevel: number,
	rebirths = 0,
): SpawnCell[] => {
	const groups = new Map<DistanceBand, { spots: { x: number; y: number }[]; distance: number }>();
	for (const spot of spots) {
		const distance = castleDistance(spot);
		const band = bandOf(distance);
		const group = groups.get(band) ?? { spots: [], distance: 0 };
		group.spots.push(spot);
		group.distance += distance;
		groups.set(band, group);
	}
	const strength = strengthOf(type);
	return [...groups.entries()]
		.sort(([a], [b]) => a.from - b.from)
		.map(([band, group]) => ({
			band,
			spots: group.spots,
			weight:
				(group.spots.length / spots.length) *
				band.tierWeights[strength] *
				spawnWeight(winChanceAt(profile, type, expectedLevelAt(type, castleLevel, rebirths, group.distance / group.spots.length))),
		}));
};
