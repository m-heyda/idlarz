import type { MerchantResourceKey } from '@/catalog/resources';
import type { ActiveBuff } from '@/lib/buffs';
import type { OfflineGrant } from '@/lib/offline/grant';
import type { OpenedChest } from '@/lib/offline/openChest';
import type { BagSlot, Drop, Equipment, EquipmentSlot, ItemInstance } from '@/types/game';

// What goes over the wire between /api/offline and the browser. Kept apart from service.ts (which pulls in node:crypto) so the client can import it.

/**
 * What the server keeps of a player's things: the bag, the worn gear, the loot pity and the auto-sell filter. The browser shows it and
 * asks for changes (`/api/inventory`); `ver` grows with every change, so the browser can tell a newer picture from an older answer.
 */
export interface Inventory {
	ver: number;
	/** The Pack Rat level the server holds: it sizes the bag, and the browser takes it with the bag (absent in rows from before it was kept) */
	packrat?: number;
	/** The most bag slots a belt has given this player (the `bagSlots` stat of the worn belt, kept like Pack Rat: slots are never taken back, so nothing in the bag is lost and a rebirth keeps them; absent: none) */
	beltSlots?: number;
	bag: BagSlot[];
	equipment: Equipment;
	lootPity: Record<string, number>;
	autoSellUpTo: string | null;
	/** Set by POST /api/rebirth: the server ran the rebirth to this count and computed its Embers. The save that carries the rebirth is capped at exactly this gain, and the bag is not wiped a second time. */
	rebirth?: {
		to: number;
		gain: number;
		/** How many epic or legendary pieces the player carried into the new run (absent: none) */ kept?: number;
		/** The player chose to keep the attribute points through this rebirth (the extra points are added on top; absent: every point went back) */ keepAttrs?: true;
	};
}

/** One of the player's own changes to what they carry: what the browser previews at once and asks the server (`/api/inventory`) to do. */
export type InventoryOp =
	| {
			action: 'equip';
			index: number;
			/** A ring goes into this ring slot instead of the default (additive: older clients leave it out) */ slot?: 'ring1' | 'ring2';
	  }
	| { action: 'unequip'; slot: EquipmentSlot }
	| { action: 'move'; from: number; to: number }
	| { action: 'organize' }
	| { action: 'discard'; index: number; qty?: number }
	| { action: 'sell'; index: number; qty?: number }
	/** Sells every bag piece up to a rarity (Quick sell in the Merchant), or every piece the junk rule names (`rule: 'junk'`, the Bag's Sell junk button) */
	| { action: 'sellJunk'; maxRarity: string }
	| { action: 'sellJunk'; rule: 'junk' }
	/** Marks a bag piece as junk (the player's flag), or takes the mark off */
	| { action: 'markJunk'; index: number; junk: boolean }
	| { action: 'autoSell'; rarity: string | null }
	| { action: 'buyShop'; id: string; qty: number }
	/** A piece of the merchant's shelf, bought by its place (`index`) and, as a check, the piece itself: the server holds the shelf and prices the piece, so a piece it never put there is refused (IDL-121) */
	| { action: 'buyOffer'; index?: number; item?: ItemInstance }
	/** The merchant's shelf (IDL-121): `rotate` asks for the shelf, rolled again when its time is up; `refresh` is a free or paid refresh. The server's clocks decide, and the answer carries the shelf (`InventoryReply.shelf`) */
	| { action: 'shelf'; mode: 'rotate' | 'refresh' }
	/** One level of a merchant upgrade (IDL-121): the server prices it from the level it knows and records the spend; the answer carries the level and the price (`InventoryReply.upgrade`) */
	| { action: 'upgrade'; id: string }
	/** The merchant's resource trades (IDL-319): priced on the server, judged against what the last save and the rates can explain (`lib/offline/trade.ts`) */
	| { action: 'sellResource'; resource: string; qty: number }
	| { action: 'buyResource'; resource: string; qty: number }
	/** Drinks one potion from the bag slot `index` (instant effects fill HP and mana, a buff is recorded with an end time) */
	| { action: 'use'; index: number }
	/** Opens the monster chest in the bag slot `index` (IDL-163): the chest leaves the bag and what it held is paid on the server (`lib/offline/openChest.ts`) */
	| { action: 'open'; index: number };

/**
 * The waiting chests and monsters as the client needs to see them. A monster is listed once the server has given it a tile: `x`, `y` and
 * the level it appeared at (`spawnLevel`, which grows with its age) are the server's. A chest is listed the same way, by number and tile;
 * opening it names that tile.
 */
interface PublicMonster {
	n: number;
	at: number;
	x: number;
	y: number;
	spawnLevel: number;
	/** Growth levels it may gain, when capped for a weak player (left out: the full growth limit) */
	growCap?: number;
	/** Which monster it is (left out by older servers: tickets then carry the fallback monster or boss) */
	type?: import('@/types/game').MonsterType;
}

export interface PublicChest {
	n: number;
	x: number;
	y: number;
}

/** A rock standing on the map: its tier, the clicks it has taken and the clicks it needs (the server's numbers). */
export interface PublicRock {
	n: number;
	x: number;
	y: number;
	tier: import('@/config/rocks').RockTier;
	hits: number;
	need: number;
}

export interface PublicTickets {
	chests: PublicChest[];
	/** The rocks standing on the map (left out by older servers) */
	rocks?: PublicRock[];
	/**
	 * How many chests this run has opened, as the server counted when it made this answer. The browser uses it to tell an answer that
	 * was made before one of its own chest opens (it still counts that chest) from one made after it. Left out by older servers.
	 */
	opened?: number;
	/** The normal monsters standing on the map (golden ones carry `lucky`) */
	monsters: (PublicMonster & { lucky: boolean })[];
	/** The boss standing on the map, if any */
	boss: PublicMonster | null;
}

export interface ClaimResult {
	/** What the absence paid; null when nothing is due (too short) */
	grant: OfflineGrant | null;
	reason: 'paid' | 'short';
	tickets: PublicTickets;
	/** The server clock (epoch seconds) the tickets' ages are measured against */
	serverNowSec: number;
	gems: number;
	/** The discovered monster types and the kills per type, as on {@link SyncResult}: the claim places the first monsters, so it must say which of them the player has met (IDL-267) */
	bestiary?: import('@/lib/offline/stats').BestiaryReport;
}

/**
 * A chest opened on the server: what was inside (rolled from a secret the browser never sees) and the gem balance afterwards. An item has
 * already been put where it goes (`received`: the part that went into the bag, the gold for what did not fit, what the auto-sell filter sold).
 * Every answer of the server's online routes may carry `inv`: the player's things, whenever the browser's `invVer` is not the current one.
 */
export type ChestReward =
	| {
			ok: true;
			loot: import('@/lib/chests').ChestLoot;
			gems: number;
			gemsTotal: number;
			tickets: PublicTickets;
			serverNowSec: number;
			received?: { convertedGold: number; autoSold: { count: number; gold: number } };
			/** The junk materials the chest held on top of its reward (already in the bag; the gold of what did not fit is in `received`) */
			junk?: Drop[];
			/** The gems and ore the chest held for the crafting bag (crafting bag key -> amount; already stored) */
			finds?: Record<string, number>;
			inv?: Inventory;
	  }
	| { ok: false; reason: 'no_ticket'; tickets: PublicTickets; serverNowSec: number; gemsTotal: number; inv?: Inventory };

/**
 * A batch of clicks on a rock, answered by the server: how many it let in (`hits` is the rock's total now), and, when the rock broke, what it dropped (`stone`, `coal` and `stash`, the ingredients that went into the crafting bag; already paid on the server).
 * `no_ticket`: there is no rock on that tile (it was broken, or it was never real).
 */
export type RockReply =
	| {
			ok: true;
			tier: import('@/config/rocks').RockTier;
			hits: number;
			need: number;
			accepted: number;
			broken: false;
			/** Left out while the rock still stands: the list is 3 kB and the browser keeps its own, so a batch of clicks answers with a few numbers */
			tickets?: PublicTickets;
			serverNowSec: number;
			gemsTotal: number;
			inv?: Inventory;
	  }
	| {
			ok: true;
			tier: import('@/config/rocks').RockTier;
			hits: number;
			need: number;
			accepted: number;
			broken: true;
			loot: { stone: number; coal: number; stash: Record<string, number> };
			tickets: PublicTickets;
			serverNowSec: number;
			gemsTotal: number;
			inv?: Inventory;
	  }
	| { ok: false; reason: 'no_ticket'; tickets: PublicTickets; serverNowSec: number; gemsTotal: number; inv?: Inventory };

/** What /api/inventory answers: whether the operation was done, the gold a sale paid, how many pieces were sold, and the player's things after it. */
export interface InventoryReply {
	ok: boolean;
	gold: number;
	count: number;
	/** The player's things as they stand now (always sent: the answer to an operation is the new truth) */
	inv: Inventory;
	serverNowSec: number;
	/** Why a refused operation was refused, when the player should be told (a `use` that did nothing, a sixth buff) */
	message?: string;
	/** The running buffs after a `use` (only on that operation) */
	buffs?: ActiveBuff[];
	/** A time-shift potion's payment (only on a `use` of one): the income of the hour and the timers it ran ahead; the browser applies it like an absence (`applyOfflineGrant`) without the rest */
	shifted?: OfflineGrant;
	/** What an opened monster chest held (only on an `open`): the income it paid as a grant with no time in it, the potion in the bag and the chest's name (IDL-163) */
	opened?: OpenedChest;
	/** The merchant's shelf as the server holds it (only on a `shelf` operation and only when it did something; times are server seconds, see `ShelfRecord`) */
	shelf?: ShelfReply;
	/** The upgrade level the server reached and what it cost (only on an `upgrade` operation that was done) */
	upgrade?: { id: string; level: number; cost: number };
}

/** Where the Gambling table stands for the player (IDL-205), in server seconds: the largest stake it takes, when the next roll is allowed, the rolls left today, the odds and the lifetime totals. */
export interface GambleStatus {
	/** The largest stake (`gambleStakeCap` of the last accepted save's gold income) */
	cap: number;
	/** The next roll is allowed from this server second on (at or before `serverNowSec`: now) */
	nextAt: number;
	rollsLeft: number;
	/** The luck the odds were worked out with, and the expected return of one gold staked */
	luck: number;
	ev: number;
	rolls: number;
	staked: number;
	paid: number;
	jackpots: number;
	last?: { stake: number; outcome: string; payout: number; at: number };
}

/**
 * The answer of POST /api/gamble. A roll (`ok: true` with an outcome) took `stake` and paid `payout` gold (0 on a Bust): the browser adds `payout - stake` to the gold it holds. A look (no stake) or a refusal carries only the status;
 * a refusal names why (`cooldown`, `daily`, `stake` out of range, `gold` the player cannot plausibly hold).
 */
export interface GambleReply {
	ok: boolean;
	/** The bag, when the roll put a chest in it and the browser's copy is older */
	inv?: Inventory;
	reason?: 'cooldown' | 'daily' | 'stake' | 'gold';
	outcome?: import('@/config/gamble').GambleOutcome['id'];
	stake?: number;
	/** The payout's worth in gold (floor(stake x mult)) */
	payout?: number;
	/** The slot machine's three reels, drawn by the server to show the face */
	reels?: import('@/config/gamble').ReelSymbol[];
	/** What was paid: gold, or units of one resource, and a Royal chest already in the bag (`inv` carries it) */
	prize?: import('@/lib/gamble').GamblePrize;
	status: GambleStatus;
	serverNowSec: number;
	gemsTotal: number;
}

/** The merchant's shelf in an answer: the offers, the server's refresh record and the gold a paid refresh cost (0 for a free one or a plain look). */
export interface ShelfReply {
	offers: ItemInstance[];
	at: number;
	paid: number;
	refresh: { windowAt: number; freeUsed: number; lastAt: number; paidAt: number };
	charged: number;
}

/**
 * The player's crafting (ledger column `craft`, docs/plan/crafting-v0.md). The crafting level is derived from `xp` and never stored on its own,
 * and survives a rebirth; `stock` (components) is a run's material and is emptied by one. A row without the column reads as `emptyCraft()`.
 */
export interface CraftState {
	/** Lifetime crafting XP */
	xp: number;
	/** Crafts done, lifetime (the seed counter for the random crafts to come: gear) */
	ord: number;
	/** Components held: component id -> count */
	stock: Record<string, number>;
	/** Bad-luck counters per tier (gear, later); empty in v0.0 */
	pity: Record<string, number>;
	/** Gold value of the resources the crafts took, lifetime: the browser pays them, the server only counts them (for the spending audit to come) */
	spent: number;
	/** Epoch ms of the last craft that went through (the 1 request per second limit) */
	last: number;
	/** The timed batches that are running (docs/plan/crafting-v0.md, Timed batch queue); at most `craftQueueSlots` of them. Empty for most players. */
	queue: CraftQueueEntry[];
	/** Time-shift potions drunk on `day` (the UTC day number): the daily cap (`TIME_SHIFT.perDay`). Absent for most players. */
	shift?: { day: number; used: number };
	/** Enchants done, lifetime: the seal counter of the enchant rolls (kept apart from `ord` so an enchant never shifts a gear craft). Absent until the first one. */
	ordEnchant?: number;
}

/**
 * One timed batch. Nothing is stored per item: the finished count is derived from the clock (`finishedOf`, lib/crafting.ts). A claim pays the
 * finished ones and shortens the entry (count down, startedAt forward by the time those took), so the same four fields stay true.
 */
export interface CraftQueueEntry {
	recipeId: string;
	/** Crafts still in this batch (finished and waiting ones included) */
	count: number;
	/** Epoch ms the first of the remaining crafts started */
	startedAt: number;
	/** Seconds one craft takes, speed multiplier included, fixed when the batch was queued */
	timeSec: number;
	/** The share of the resources the batch paid (`craftCostFactor`, left out = 1: no discount), so a cancel refunds what was charged whatever the player owns later */
	costFactor?: number;
}

/** Why a craft was refused (nothing is charged and nothing is changed) */
export type CraftRefusal =
	| 'bad_request'
	| 'unknown_recipe'
	| 'not_craftable'
	| 'locked'
	| 'too_fast'
	| 'no_components'
	/** The resources of a craft are more than the player could plausibly hold (IDL-121) */
	| 'no_resources'
	| 'stock_full'
	| 'bag_full'
	| 'queue_full'
	| 'no_batch'
	| 'nothing_ready'
	| 'not_in_stash'
	| 'bad_item'
	| 'bad_affix'
	| 'affix_cap'
	| 'needs_ichor'
	| 'already_have';

/** What /api/craft answers: whether it was done, why not, how many were made, and the bag and crafting state as they stand now. */
export interface CraftReply {
	ok: boolean;
	reason?: CraftRefusal;
	/** Crafts delivered by this request (instant crafts, or the claimed ones) */
	crafted: number;
	/** Crafts this request put into the queue */
	queued?: number;
	/** Items a stash withdrawal moved into the bag */
	moved?: number;
	/** What a cancel gives back of the browser-held resources (the browser adds it) */
	refund?: { key: MerchantResourceKey; qty: number }[];
	inv: Inventory;
	craft: CraftState;
	serverNowSec: number;
}

/**
 * What `GET /api/auth/me?game=1` adds for a player who is about to enter the game: the bag, the worn gear and the crafting state as the ledger holds them, in the same shape the
 * online answers use (`Inventory`, `CraftState`), so the first render of the Bag and of its Crafting tab already has them. `inv` is null while the account has no ledger yet (a brand-new account).
 */
export interface BootSnapshot {
	inv: Inventory | null;
	craft: CraftState;
	/** The server's clock in seconds, for the crafting queue's progress */
	serverNowSec: number;
}

/** What /api/rebirth answers: whether the server ran the rebirth, the Embers it pays, and the inventory the new run starts with (the starter kit). */
export interface RebirthReply {
	ok: boolean;
	/** Why not (the stored save does not meet the requirements, or the rebirth would pay nothing) */
	reason?: 'not_ready' | 'no_embers' | 'bad_keep';
	/** The rebirth count this rebirth leads to, and the Embers it pays (0 when refused) */
	to: number;
	gain: number;
	inv: Inventory;
	/** The epic and legendary pieces the server carried into the new bag (the browser builds the same bag from them) */
	kept?: import('@/types/game').ItemInstance[];
	/** The attribute points stayed as they were (the player chose so); absent: every point went back to spend again */
	keepAttrs?: boolean;
	/** The paragon record after the rebirth, when the player chose to take the paragon points back (the browser puts it right); absent: the paragon points are untouched */
	paragon?: import('@/lib/offline/paragon').Paragon;
	serverNowSec: number;
}

/** What /api/spawn answers: the tickets as they stand, and when to ask again. */
export interface SyncResult {
	tickets: PublicTickets;
	serverNowSec: number;
	gemsTotal: number;
	/** Seconds until the next chest or monster is due (null: the map is full) */
	nextInSec: number | null;
	/** The player's combat as of now (a running fight is carried forward by every request) */
	combat: import('@/lib/offline/fightTypes').CombatView;
	inv?: Inventory;
	/** Earned achievements (always on this poll) and any paid by this request */
	achievements?: import('@/lib/offline/achievements').AchievementReport;
	/** The discovered monster types and the kills per type (on every online answer, so a fight that discovers one shows it at once) */
	bestiary?: import('@/lib/offline/stats').BestiaryReport;
}

/** What /api/fight answers: the combat picture, plus the tickets and gems (a won fight changes both). */
export interface FightReply {
	combat: import('@/lib/offline/fightTypes').CombatView;
	tickets: PublicTickets;
	serverNowSec: number;
	gemsTotal: number;
	/** False when an asked-for action was refused (cooldown, mana, no potion left, no such monster) */
	accepted: boolean;
	/** The discovered monster types and the kills per type, as on {@link SyncResult} */
	bestiary?: import('@/lib/offline/stats').BestiaryReport;
	/** A click on a monster while a fight was open: it joined the queue, left it, or the queue was full */
	queued?: import('@/lib/offline/fightTypes').QueueResult;
	inv?: Inventory;
}
