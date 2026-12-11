import type { ItemStats } from './stats';

/**
 * Armour sets. A set's pieces are the items whose `set` field names it (see catalog/index.ts), so adding a piece to a
 * set is done on the item. `bonuses` maps "pieces worn" to the extra stats that count gives (every threshold reached
 * applies, so the bonuses add up); both rings count, so a full set of 14 slots needs both rings, the belt, a weapon and an off hand.
 *
 * Bonuses are big on purpose, in the manner of Diablo sets: a few pieces already change a build, a full set makes it. They
 * may carry the set-only stats (`incomePct`, `xpPct`, `killRewardPct`, `offlineEff`, `offlineCapHours`, `clickPct`,
 * `damagePct`, `maxHpPct`); the server derives every economy one from the saved gear (`lib/gearEconomy.ts`), so they pay
 * out on the server's side too. The wood, cloth and steel families are plain loot with no set bonus.
 */
export interface SetDef {
	id: string;
	label: string;
	/** One line on what the set is for (the generated item catalog prints it) */
	theme: string;
	bonuses: Record<number, ItemStats>;
	/** true: the set no longer drops or sells (IDL-55); owned pieces keep their bonuses, but guides and lists leave it out */
	retired?: boolean;
}

export const SET_DEFS: SetDef[] = [
	{
		id: 'obsidian',
		label: 'Obsidian Set',
		theme: "The prospector's set: it pays the kingdom (income, XP, kill rewards, away time) and keeps its wearer alive, without raw offence.",
		// IDL-150 (2026-11-24): rare, epic and legendary pieces now carry x1.1 / x1.25 / x1.5 on their base stats (`RARITIES`), so the flat combat parts of the bonus (armor, max HP, damage) are scaled x1.2, the middle of that
		// range, to stay the same share of a kit (a full Obsidian kit at item level 60 has 261 armor and 387 max HP common, 325 and 480 epic; the 12-piece bonus was 22 and 60, now 26 and 72). The economy parts (income, XP,
		// kill reward, click, away time, gold find) are untouched: rarity does not scale them and the perk family caps (`catalog/perkCaps.ts`) hold them.
		bonuses: {
			2: { incomePct: 6, maxHp: 24 },
			4: { xpPct: 10, goldFind: 10, armor: 7 },
			6: { killRewardPct: 12, damage: 6, luck: 3 },
			9: { offlineEff: 15, clickPct: 10, incomePct: 8, maxHp: 48 },
			12: { incomePct: 12, xpPct: 15, killRewardPct: 25, offlineCapHours: 3, goldFind: 20, armor: 12, superCrit: 6 },
		},
	},
	// ---- the special sets S1-S3 (decided 2026-11-07, IDL-39; docs/plan/28-reuse-items-and-stats.md section 1): 14 pieces each, thresholds 3 / 6 / 9 / 12 / 14. Each drops from one boss (`BOSS_LOOT`:
	// Sunhoney from the Fields', Blightbound from the Blight's, Ashen Warlord from the Cinder Warlord), at its boss's item levels and always legendary (`SET_WINDOW_START`, `SET_POWER` in items/grades.ts).
	// Tuned 2026-12-11 with `fight-sim` (the rebirth heroes of lib/fightSim.ts against the late bosses) and `scripts/perk-caps.ts`: a full set stays inside the family caps of `PERK_CAPS` (income 50, XP 50,
	// kill reward 60, click 40, damage 50). The flat armor of Ashen Warlord's first draft (24 in all) was nothing next to the 1,300 armor of a kit at item level 70, so it became Thorns (12 % in all, cap 25).
	{
		id: 'sunhoney',
		label: 'Sunhoney Raiment',
		theme: 'The economy set: income, XP, kill rewards, away time and gold find, and no defence in its bonus.',
		bonuses: {
			3: { incomePct: 8, goldFind: 10 },
			6: { xpPct: 10, clickPct: 8 },
			9: { killRewardPct: 20, offlineEff: 10, incomePct: 10 },
			12: { incomePct: 10, xpPct: 10, offlineCapHours: 3, goldFind: 10, clickPct: 6 },
			14: { incomePct: 10, xpPct: 12, killRewardPct: 28, offlineEff: 10, offlineCapHours: 3, goldFind: 10, clickPct: 6 },
		},
	},
	{
		id: 'ashen_warlord',
		label: 'Ashen Warlord',
		theme: 'The combat plate: percent damage and HP, thorns, crits and a slow regeneration.',
		bonuses: {
			3: { damagePct: 6, thorns: 3 },
			6: { maxHpPct: 10, critChance: 4 },
			9: { damagePct: 12, thorns: 4, regen: 2 },
			12: { damagePct: 10, maxHpPct: 8, critChance: 4, thorns: 3 },
			14: { damagePct: 10, maxHpPct: 7, critChance: 4, regen: 2, killRewardPct: 10, thorns: 2 },
		},
	},
	{
		id: 'blightbound',
		label: 'Blightbound',
		theme: 'The caster and leech set: the strongest raw power, fragile (half the armor and max HP of other pieces).',
		bonuses: {
			3: { damagePct: 8, luck: 3 },
			6: { lifeLeech: 3, critChance: 4 },
			9: { damagePct: 12, luck: 5, superCrit: 4 },
			12: { damagePct: 10, lifeLeech: 2, critChance: 3, luck: 4 },
			14: { damagePct: 10, lifeLeech: 3, critChance: 3, luck: 3, superCrit: 6 },
		},
	},
];
