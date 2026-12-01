// Named bands of castle distance (Chebyshev tiles), so biome, monster and chest rules all share one vocabulary and a tweak is a
// one-line edit here. `bandOf` in src/lib/distance.ts finds the band of a distance.
//
// `from` is the first distance in the band; a band ends where the next one starts, and the last one is open-ended. Distance 0
// (the castle tile) counts as the first band. `dangerOffset` is extra spawn levels for monsters in the band; it is 0 in the home and
// outskirts bands, +1 in the frontier and +2 in the wilds (`rollSpawnLevel` adds it to the danger bonus of 1 level per 8 tiles). `tierWeights` is the weak : mid : strong mix of new monsters.

export type DistanceBandId = 'home' | 'outskirts' | 'frontier' | 'wilds';

export interface DistanceBand {
	id: DistanceBandId;
	/** First castle distance of the band (inclusive) */
	from: number;
	/** Levels added to monsters spawned in this band, on top of the danger bonus. 0 = no effect. */
	dangerOffset: number;
	/** How often a new monster of each strength class is picked in this band, relative to the others (`StrengthClass`, {@link strengthOf}): weak : mid : strong. */
	tierWeights: Record<StrengthClass, number>;
}

/** A monster's strength class: how far up the ladder its biome stands (`strengthOf`). */
export type StrengthClass = 'weak' | 'mid' | 'strong';

/**
 * Where the strength classes split, by the first level of a monster's spawn window (`MonsterDef.spawnWindow.base`): up to `weakMaxBase` is weak (plains, coast, forest, hills), up to `midMaxBase` is mid (swamp, lake, tundra, jungle), above it
 * strong (fields, orchard, blight, battlefield). Starting points for the balance pass (IDL-404), not measured limits.
 */
export const STRENGTH_CLASSES = { weakMaxBase: 6, midMaxBase: 16 } as const;

// Ordered by `from`, ascending (checked by tests/world/distance.test.ts).
/**
 * Distance bands: home 1-6, outskirts 7-12, frontier 13-21, wilds 22+, read by {@link bandOf}. `rollSpawnLevel` reads each band's `dangerOffset` (frontier +1, wilds +2 levels on top of the danger bonus), and the server's type pick reads its `tierWeights`
 * (weak : mid : strong, home 3:2:1, outskirts 2:2:1, frontier 1:2:2, wilds 1:2:4; decided 2026-11-07, docs/plan/20 section 4). The offsets are smaller than the +0/+2/+5/+9 first planned: the band weights already move the mix outward, and every rebirth lifts the windows by 4 levels.
 *
 * @category Monsters/Spawning
 * @order 6
 */
export const DISTANCE_BANDS: readonly DistanceBand[] = [
	{ id: 'home', from: 1, dangerOffset: 0, tierWeights: { weak: 3, mid: 2, strong: 1 } }, // 1-6
	{ id: 'outskirts', from: 7, dangerOffset: 0, tierWeights: { weak: 2, mid: 2, strong: 1 } }, // 7-12
	{ id: 'frontier', from: 13, dangerOffset: 1, tierWeights: { weak: 1, mid: 2, strong: 2 } }, // 13-21
	{ id: 'wilds', from: 22, dangerOffset: 2, tierWeights: { weak: 1, mid: 2, strong: 4 } }, // 22+
];
