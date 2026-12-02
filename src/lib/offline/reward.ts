import type { StoredSave } from '@/lib/cloudSave/pipeline';
import { growthLimits } from '@/lib/offline/prestigeOfCore';
import { CRAFTING } from '@/config/crafting';
import { LEGENDARY_FIRST } from '@/catalog/lootConfig';
import { rollKillLoot } from '@/lib/loot';
import { deedBonuses } from '@/lib/deeds';
import { masteryBonusesFor } from '@/lib/mastery';
import { levelAtAge } from '@/lib/monsters';
import { addTotals, type Ledger } from '@/lib/offline/ledger';
import { ownedBases, receiveInto, sellContextOf } from '@/lib/offline/inventory';
import { sealedRng } from '@/lib/offline/seal';
import { legendaryCount, recordKill, recordLegendaries, recordSkillFragments } from '@/lib/offline/stats';
import { monsterTypeOf, takeMonster, type MonsterTicket } from '@/lib/offline/tickets';
import type { Drop } from '@/types/game';

// SERVER ONLY. What a kill pays: rolled from a secret against the monster's ticket, at the level its age has earned.

export interface KillPayout {
	level: number;
	lucky: boolean;
	gold: number;
	xp: number;
	hide: number;
	items: Drop[];
	/** What the drops became: the part that went into the bag, the gold for what did not fit, and what the auto-sell filter sold */
	stored: Drop[];
	convertedGold: number;
	autoSold: { count: number; gold: number };
	pity: Record<string, number>;
	/** The ingredients that went into the crafting bag (key -> amount actually stored) */
	stash: Record<string, number>;
}

/** Adds ingredients to the crafting bag stock, each key up to `CRAFTING.componentCap` (what does not fit is lost, like the other component deliveries). Returns the new stock and what was stored. */
export const stashIn = (
	stock: Readonly<Record<string, number>>,
	add: Readonly<Record<string, number>>,
): { stock: Record<string, number>; stored: Record<string, number> } => {
	const next = { ...stock };
	const stored: Record<string, number> = {};
	for (const [key, qty] of Object.entries(add)) {
		const room = Math.max(0, CRAFTING.componentCap - (next[key] ?? 0));
		const n = Math.min(room, Math.floor(qty));
		if (n <= 0) continue;
		next[key] = (next[key] ?? 0) + n;
		stored[key] = n;
	}
	return { stock: next, stored };
};

/**
 * Pays the kill of ticket `n`: the ticket leaves the bank, the roll is sealed on the number of kills this run (so a replay cannot roll
 * it again), and the gold, XP and hide go into what the server has granted. Null when the ticket is not there.
 *
 * The kill is paid from the ticket's spawn level and age ({@link levelAtAge}), never from a level the client claims; the roll is sealed on the number of kills this run ({@link sealedRng}).
 *
 * @category Combat/A fight
 * @order 10
 */
export const payKill = (
	secret: string,
	userId: string,
	ledger: Ledger,
	stored: StoredSave,
	n: number,
	nowSec: number,
	fight?: { elapsedSec: number; flawless: boolean },
): { ledger: Ledger; payout: KillPayout } | null => {
	const taken = takeMonster(ledger.bank, n);
	if (!taken) return null;
	const ticket: MonsterTicket = taken.ticket;
	const type = monsterTypeOf(ticket);
	const level = levelAtAge(ticket.spawnLevel ?? 1, nowSec - ticket.at, growthLimits(stored), ticket.growCap);
	const ordKill = ledger.ordKill + 1;
	const rng = sealedRng(secret, userId, ledger.runId, 'kill', ordKill);
	const { luck, goldFind, killRewardPct } = stored.summary.derived;
	// the Paragon upgrades the save's summary carries (absent with none)
	const paragonFx = stored.summary.derived.idol;
	const inv = ledger.inv!;
	const mastery = masteryBonusesFor(type, ledger.stats.masteryClaimed, ledger.stats.biomeClaimed);
	const deed = deedBonuses(ledger.stats.milestonesClaimed);
	const loot = rollKillLoot(
		{ type, level },
		{
			goldPerSec: stored.summary.rates.gold,
			xpPerSec: stored.summary.rates.xp * (1 + stored.summary.xpGainPct / 100),
			hidePerSec: stored.summary.rates.hide,
			luck,
			goldFind,
			killRewardPct,
			owned: ownedBases(inv),
			pity: inv.lootPity,
			// the first legendary is guaranteed: a boss kill by a hero of level 15 or more, while the account has never been given one (IDL-402)
			firstLegendary: ticket.kind === 'boss' && ledger.stats.legendaries === 0 && stored.summary.level >= LEGENDARY_FIRST.minHeroLevel,
			lucky: ticket.lucky,
			masteryGoldPct: mastery.gold,
			masteryXpPct: mastery.xp,
			masteryLootPct: mastery.loot,
			deedGoldPct: deed.gold,
			deedXpPct: deed.xp,
			chestDropPts: paragonFx?.chestDropPts,
			epicFindPct: paragonFx?.epicFindPct,
		},
		rng,
	);
	// the drops go where they go on the server: the bag (or gold when it is full, or the auto-sell filter), and the pity counters move on
	const received = receiveInto(inv, loot.items, sellContextOf(stored.core), loot.pity);
	const stashed = stashIn(ledger.craft.stock, loot.stash);
	return {
		ledger: {
			...ledger,
			craft: Object.keys(stashed.stored).length > 0 ? { ...ledger.craft, stock: stashed.stock } : ledger.craft,
			bank: taken.bank,
			ordKill,
			stats: recordSkillFragments(
				recordLegendaries(
					recordKill(ledger.stats, {
						type,
						lucky: ticket.lucky,
						boss: ticket.kind === 'boss',
						ms: fight ? fight.elapsedSec * 1000 : undefined,
						flawless: fight?.flawless,
					}),
					legendaryCount(loot.items),
				),
				stashed.stored,
			),
			inv: received.inv,
			granted: addTotals(ledger.granted, { gold: loot.gold + received.received.convertedGold + received.received.autoSold.gold, xp: loot.xp, hide: loot.hide }),
		},
		payout: {
			level,
			lucky: ticket.lucky,
			gold: loot.gold,
			xp: loot.xp,
			hide: loot.hide,
			items: loot.items,
			stored: received.received.stored,
			convertedGold: received.received.convertedGold,
			autoSold: received.received.autoSold,
			pity: loot.pity,
			stash: stashed.stored,
		},
	};
};
