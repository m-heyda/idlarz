import { GEMS_CAP } from '@/config/economy';
import { DAILY_BONUS_GEMS, gemItemById } from '@/config/gemShop';
import { allocatePoints, attributeBudget, clearedAttrs, levelOfXp, newAttrs, spentOf, type Attrs } from '@/lib/offline/attrs';
import { applySpend, claimDaily, clearPending, dailyInfo, refundPending, rollDailyChest, serverDay } from '@/lib/offline/gems';
import {
	allocateParagon,
	fitParagon,
	newParagon,
	paragonBonusPoints,
	paragonBudget,
	paragonFree,
	paragonSpent,
	rebirthRespecParagon,
	type Paragon,
} from '@/lib/offline/paragon';
import type {
	CharacterReply,
	CharacterRequest,
	ParagonReply,
	ParagonRequest,
	GemsReply,
	GemsRequest,
	MasteryReply,
	MasteryRequest,
	PendingIdentity,
} from '@/lib/offline/gemTypes';
import { claimAllMastery, claimBiomeGoal, claimMastery } from '@/lib/offline/mastery';
import { recordCuriosity } from '@/lib/offline/curiosity';
import type { IdentityInfo, IdentityRepo } from '@/lib/offline/identity';
import type { StoredSave } from '@/lib/cloudSave/pipeline';
import { rollChestLoot } from '@/lib/chests';
import { LOOT_SOURCES } from '@/catalog/lootConfig';
import { resolveSourceLevel, rollJunkLoot } from '@/lib/loot';
import { rollGemFind } from '@/lib/luck';
import type { Rng } from '@/lib/rng';
import { clearBuffsOnRebirth } from '@/lib/buffs';
import { applyUse } from '@/lib/offline/consumables';
import { applyOpen } from '@/lib/offline/openChest';
import { combatView, dismissTicket, runCombat, type CombatEnv } from '@/lib/offline/fight';
import { CAST_EVENT_KINDS, type CombatCommand, type QueueResult } from '@/lib/offline/fightTypes';
import { addTotals, type GrantTotals, type Ledger } from '@/lib/offline/ledger';
import { MERCHANT_UPGRADES } from '@/config/merchant';
import { RECIPE_BY_ID } from '@/catalog/recipes';
import { craftCostFactor, craftNeeds } from '@/lib/crafting';
import { applyOp, growBag, needsNoFight, ownedBases, receiveInto, sellContextOf, shopCostOf, type InventoryOp } from '@/lib/offline/inventory';
import { sealedRng } from '@/lib/offline/seal';
import { legendaryCount, recordChest, recordCraft, recordCraftedRare, recordLegendaries, recordRock, recordSkillCores } from '@/lib/offline/stats';
import { buyResource, buyUpgrade, returnResources, sellResource, spendGold, spendResources, upgradesWithServerLevels } from '@/lib/offline/trade';
import { buyOffer, shelfAfterRebirth, shelfStep } from '@/lib/offline/shelf';
import { gambleStatus, gambleStep } from '@/lib/offline/gamble';
import {
	UNCLAIMED_SEC,
	bankContext,
	lookAtMap,
	mapLoader,
	mirrorAchievements,
	publicTickets,
	withLedger,
	type ServiceDeps,
	type StepOutcome,
} from '@/lib/offline/service';
import { advanceBank, rockAt, rocksOf, secondsToNext, takeChestAt, type TicketBank } from '@/lib/offline/tickets';
import { ROCK_TIERS } from '@/config/rocks';
import { miningPower, rollRockLoot, takeClicks } from '@/lib/rocks';
import { stashIn } from '@/lib/offline/reward';
import { moveIngredientStacks } from '@/lib/offline/ingredientMove';
import {
	applyCancel,
	applyClaim,
	applyClaimAll,
	applyCraft,
	applyWithdraw,
	craftedGearAdded,
	type CraftEnv,
	applyEnchant,
	type EnchantMode,
} from '@/lib/offline/craft';
import type { ChestReward, RockReply, GambleReply, CraftReply, FightReply, Inventory, InventoryReply, RebirthReply, SyncResult } from '@/lib/offline/types';
import { rebirthInventory } from '@/lib/offline/inventory';
import { judgeRebirth } from '@/lib/cloudSave/serverRebirth';
import { prestigeOfCore } from '@/lib/offline/prestigeOfCore';
import { mergeJunkStacks } from '@/lib/offline/junkMerge';
import { gemCraftOf } from '@/config/gemShop';
import { craftForge, craftLuckBonus } from '@/utils/game/merchant';
import { keepCandidates, keepSlots, resolveKeep, type KeepRef } from '@/lib/rebirthKeep';
import { claimAchievement, claimAllAchievements, reportOf, settleAchievements, type AchievementUnlock } from '@/lib/offline/achievements';
import { bestiaryOf } from '@/lib/offline/stats';
import { breakSkill, setAuto, setLoadout, skillsReportOf, unlockSkill } from '@/lib/offline/skillbook';
import { SKILLS_REFUSAL_MESSAGE, type SkillsReply, type SkillsRequest } from '@/lib/offline/skillsTypes';
import { characterLevelOf } from '@/lib/offline/profile';
import { applyTutorial, type TutorialReply, type TutorialRequest } from '@/lib/offline/tutorial';
import { applyPets, type PetsReply, type PetsRequest } from '@/lib/offline/pets';

// The server's side of play while the player is here: spawns, chests and fights. The server mints the tickets from its own clock, puts
// the monsters on the map, rolls the contents from a secret and runs every fight (see fight.ts). Each call is one compare-and-swap on the
// ledger, carries an idempotency key (a repeated request gets the stored answer) and refuses to work when an absence has not been claimed
// yet (the client claims first, see claimOffline), so time spent away is never credited at full speed.

/** The most time one online call will run the spawn timers forward. */
const MAX_ONLINE_STRETCH_SEC = 7200;

export type Online<T> = { kind: 'no_save' } | { kind: 'claim_first' } | { kind: 'ok'; value: T };

/** What a step gets: the ledger with its bank brought up to now (and the monsters placed), the save, and the clock. */
interface StepContext {
	ledger: Ledger;
	stored: StoredSave;
	bank: TicketBank;
	nowSec: number;
	env: CombatEnv;
	/** Looks at the land again (for monsters the step itself made appear) */
	place: (bank: TicketBank) => Promise<TicketBank>;
}

type Body<T> = (ctx: StepContext) => { ledger: Ledger; value: T } | Promise<{ ledger: Ledger; value: T }>;

/** The answer with the player's things attached when the browser's copy (`invVer`) is not the current one. */
const withInventory = <T>(value: T, inv: Inventory | null, invVer: number | undefined): T =>
	inv && inv.ver !== invVer && typeof value === 'object' && value !== null ? { ...value, inv } : value;

/**
 * The answer with the achievements attached when this request paid one (the toast) or when the caller wants the full list (the spawn poll the browser starts from).
 * Every online reply can carry it, so a payout is never missed whichever request found it.
 */
const withAchievements = <T>(value: T, ledger: Ledger, fresh: AchievementUnlock[], list: boolean, summary: StoredSave['summary']): T => {
	if (!(fresh.length > 0 || list) || typeof value !== 'object' || value === null) return value;
	// the answer was made before the payout: a gem balance in it is brought up to date, so nothing in the browser sets the older number over the new one
	const gems = fresh.length > 0 && 'gemsTotal' in value ? { gemsTotal: ledger.gems } : {};
	return { ...value, ...gems, achievements: reportOf(ledger, fresh, summary) };
};

/** The answer with the player's monster discoveries and kill counts attached (a few dozen small numbers; the browser shows silhouettes until a type is in `seen`). */
const withBestiary = <T>(value: T, ledger: Ledger): T =>
	typeof value === 'object' && value !== null ? { ...value, bestiary: bestiaryOf(ledger.stats) } : value;

/** The answer with the skillbook attached (IDL-420): a few small maps, so the Skills tab and the hotbar are always as the server has them (a kill gives skill XP, a loadout change moves the slots). */
const withSkills = <T>(value: T, ledger: Ledger, stored: StoredSave): T =>
	typeof value === 'object' && value !== null
		? { ...value, skills: skillsReportOf(ledger.stats.skillbook, ledger.craft.stock, characterLevelOf(stored.core), stored.core.playerClass) }
		: value;

const onlineStep = async <T>(
	deps: ServiceDeps,
	userId: string,
	key: string | null,
	nowMs: number,
	body: Body<T>,
	invVer?: number,
	listAchievements = false,
): Promise<Online<T>> => {
	const loadMap = mapLoader(deps, userId);
	let unlocked: AchievementUnlock[] = [];
	const done = await withLedger(deps, userId, nowMs, async (ledger, stored): Promise<StepOutcome<{ claimFirst: true } | { claimFirst: false; value: T }>> => {
		unlocked = [];
		// a replay (a lost answer) is the same answer, but the discoveries are told as they stand now
		if (key && ledger.lastKey === key && ledger.lastResult)
			return { ledger, result: { claimFirst: false, value: withSkills(withBestiary(ledger.lastResult as T, ledger), ledger, stored) } };
		const anchorMs = Math.max(ledger.anchorAt, stored.serverSavedAt);
		if ((nowMs - anchorMs) / 1000 > UNCLAIMED_SEC) return { ledger, result: { claimFirst: true } };

		const nowSec = nowMs / 1000;
		const rollFor = (kind: string, n: number): Rng => sealedRng(deps.secret, userId, ledger.runId, kind, n);
		const place = (bank: TicketBank) => lookAtMap(loadMap, bank, stored, rollFor);
		const dt = Math.min(MAX_ONLINE_STRETCH_SEC, Math.max(0, nowSec - ledger.bank.accAt));
		const looked = await place(ledger.bank);
		const advanced = { ...advanceBank(looked, dt, bankContext(stored), rollFor).bank, accAt: nowSec };
		const bank = await place(advanced);
		const env: CombatEnv = { secret: deps.secret, userId, stored, nowSec };
		// ingredient stacks the player held before the Crafting bag existed move over (a pass that finds nothing once it has run)
		const out = await body({ ledger: mergeJunkStacks(moveIngredientStacks({ ...ledger, bank })), stored, bank, nowSec, env, place });
		// what this request made due is paid now, so the answer (and its stored copy, which a retry gets back) carries the toast
		const settled = settleAchievements(out.ledger, stored.summary, nowMs);
		unlocked = settled.unlocked;
		const value = withSkills(
			withBestiary(withAchievements(out.value, settled.ledger, settled.unlocked, listAchievements, stored.summary), settled.ledger),
			settled.ledger,
			stored,
		);
		// a poll (no key) keeps the record of the last keyed request: its answer may still have to be replayed for a retry
		return {
			ledger: { ...settled.ledger, anchorAt: nowMs, ...(key ? { lastKey: key, lastResult: value } : {}) },
			result: { claimFirst: false, value },
			skipWrite: !key,
		};
	});
	if (done.kind === 'no_save') return done;
	if (done.result.claimFirst) return { kind: 'claim_first' };
	await mirrorAchievements(deps, userId, unlocked, nowMs);
	return { kind: 'ok', value: withInventory(done.result.value, done.ledger.inv, invVer) };
};

/** Carries the player's combat up to now, then the monsters it killed are paid and gone: the tickets in the answer are the ones that remain. */
const withCombat = (ctx: StepContext, since: number | undefined, ask: Parameters<typeof runCombat>[2] = {}) => {
	const ran = runCombat(ctx.ledger, ctx.env, { ...ask, ack: since });
	const view = combatView(ran.ledger, ctx.env, since ?? ran.ledger.combat?.eventNo ?? 0, ran.behind, secondsToNext(ran.ledger.bank, bankContext(ctx.stored)));
	return { ledger: ran.ledger, view, queued: ran.queued };
};

/** The chests and monsters that have appeared by now, when the next one is due, and the state of the player's combat. */
export const syncTickets = (deps: ServiceDeps, userId: string, nowMs: number, since?: number, invVer?: number): Promise<Online<SyncResult>> =>
	onlineStep(
		deps,
		userId,
		null,
		nowMs,
		(ctx) => {
			const { ledger, view } = withCombat(ctx, since);
			return {
				ledger,
				value: {
					tickets: publicTickets(ledger.bank, ledger.ordChest),
					serverNowSec: ctx.nowSec,
					gemsTotal: ledger.gems,
					nextInSec: secondsToNext(ledger.bank, bankContext(ctx.stored)),
					combat: view,
				},
			};
		},
		invVer,
		true,
	);

/**
 * Opens the waiting chest that stands on tile (x, y); a tile without one gives `no_ticket`. The reward is sealed on the number of
 * chests opened this run, so reloading or retrying cannot roll it again.
 */
export const redeemChest = (
	deps: ServiceDeps,
	userId: string,
	key: string,
	spot: { x: number; y: number },
	nowMs: number,
	invVer?: number,
): Promise<Online<ChestReward>> =>
	onlineStep(
		deps,
		userId,
		key,
		nowMs,
		({ ledger, stored, bank, nowSec }): { ledger: Ledger; value: ChestReward } => {
			const taken = takeChestAt(bank, spot.x, spot.y);
			if (!taken) {
				return {
					ledger: { ...ledger, bank },
					value: { ok: false, reason: 'no_ticket', tickets: publicTickets(bank, ledger.ordChest), serverNowSec: nowSec, gemsTotal: ledger.gems },
				};
			}
			const { luck, goldFind } = stored.summary.derived;
			const ordChest = ledger.ordChest + 1;
			const rng = sealedRng(deps.secret, userId, ledger.runId, 'chest', ordChest);
			const rolled = rollChestLoot(
				{
					rates: stored.summary.rates,
					luck,
					goldFind,
					bag: ledger.inv!.bag,
					castleLevel: stored.summary.castleLevel,
					autoSellUpTo: ledger.inv!.autoSellUpTo,
					owned: ownedBases(ledger.inv!),
				},
				rng,
			);
			// an XP chest pays like every other XP the player earns: with the XP bonus (kills and the passive XP already do)
			const loot = rolled.kind === 'xp' ? { ...rolled, xp: Math.floor(rolled.xp * (1 + stored.summary.xpGainPct / 100)) } : rolled;
			const gems = rollGemFind(luck, rng);
			// every chest also holds some junk materials (IDL-312), rolled last so the reward above is the one it always was; the level is the chest's own
			const junkRoll = rollJunkLoot(
				{
					level: resolveSourceLevel(LOOT_SOURCES.chest.level!, stored.summary.castleLevel),
					gold: stored.summary.rates.gold * 600,
					luck,
					boss: false,
					lucky: false,
					chest: true,
				},
				rng,
			);
			const junkDrops = junkRoll.drops;
			const finds = stashIn(ledger.craft.stock, junkRoll.stash); // the gems and ore of the chest go into the crafting bag

			const granted: Partial<GrantTotals> = { gems };
			if (loot.kind === 'gold' || loot.kind === 'boost') granted.gold = loot.gold;
			else if (loot.kind === 'bundle') for (const item of loot.items) granted[item.resource] = (granted[item.resource] ?? 0) + item.amount;
			else if (loot.kind === 'xp') granted.xp = loot.xp;
			// an item goes into the server's bag (or is sold by the auto-sell filter); the gold of the ones that did not fit is the player's too
			let inv = ledger.inv!;
			let received: { convertedGold: number; autoSold: { count: number; gold: number } } | undefined;
			if (loot.kind === 'item') {
				const result = receiveInto(inv, [loot.drop], sellContextOf(stored.core));
				inv = result.inv;
				received = { convertedGold: result.received.convertedGold, autoSold: result.received.autoSold };
				granted.gold = (granted.gold ?? 0) + received.convertedGold + received.autoSold.gold;
			}
			const junkIn = receiveInto(inv, junkDrops, sellContextOf(stored.core));
			inv = junkIn.inv;
			if (junkIn.received.convertedGold > 0) {
				received = { convertedGold: (received?.convertedGold ?? 0) + junkIn.received.convertedGold, autoSold: received?.autoSold ?? { count: 0, gold: 0 } };
				granted.gold = (granted.gold ?? 0) + junkIn.received.convertedGold;
			}
			const next: Ledger = {
				...ledger,
				bank: taken.bank,
				ordChest,
				stats: loot.kind === 'item' ? recordLegendaries(recordChest(ledger.stats), legendaryCount([loot.drop])) : recordChest(ledger.stats),
				craft: Object.keys(finds.stored).length > 0 ? { ...ledger.craft, stock: finds.stock } : ledger.craft,
				inv,
				gems: Math.min(GEMS_CAP, ledger.gems + gems),
				granted: addTotals(ledger.granted, granted),
			};
			return {
				ledger: next,
				value: {
					ok: true,
					loot,
					gems,
					gemsTotal: next.gems,
					tickets: publicTickets(taken.bank, ordChest),
					serverNowSec: nowSec,
					...(received ? { received } : {}),
					junk: junkIn.received.stored,
					...(Object.keys(finds.stored).length > 0 ? { finds: finds.stored } : {}),
				},
			};
		},
		invVer,
	);

/**
 * A batch of `clicks` on the rock that stands on tile (x, y) (IDL-376). The server lets in what a person could have clicked since the last batch (`takeClicks`), keeps the rock's hit count in the bank, and when it reaches the clicks the rock's tier needs, breaks it:
 * the loot is rolled from the secret, sealed on the number of rocks broken this run, and paid here (stone and coal into the granted totals, ingredients into the crafting bag). A tile with no rock gives `no_ticket`.
 */
export const hitRock = (
	deps: ServiceDeps,
	userId: string,
	key: string,
	spot: { x: number; y: number },
	clicks: number,
	nowMs: number,
	invVer?: number,
): Promise<Online<RockReply>> =>
	onlineStep(
		deps,
		userId,
		key,
		nowMs,
		({ ledger, stored, bank, nowSec }): { ledger: Ledger; value: RockReply } => {
			const rock = rockAt(bank, spot.x, spot.y);
			if (!rock) {
				return {
					ledger: { ...ledger, bank },
					value: { ok: false, reason: 'no_ticket', tickets: publicTickets(bank, ledger.ordChest), serverNowSec: nowSec, gemsTotal: ledger.gems },
				};
			}
			const need = ROCK_TIERS[rock.tier].clicks;
			const { accepted, tokens } = takeClicks(rock, clicks, nowSec);
			// Mining Power (Ember shop): each click that gets in counts for more hits; the rate cap above counted real clicks
			const hits = Math.min(need, rock.hits + accepted * miningPower(prestigeOfCore(stored.core)));
			if (hits < need) {
				const next: TicketBank = { ...bank, rocks: rocksOf(bank).map((r) => (r.n === rock.n ? { ...r, hits, tokens, hitAt: nowSec } : r)) };
				return {
					ledger: { ...ledger, bank: next },
					value: {
						ok: true,
						tier: rock.tier,
						hits,
						need,
						accepted,
						broken: false,
						serverNowSec: nowSec,
						gemsTotal: ledger.gems,
					},
				};
			}
			const rocksBroken = (bank.rocksBroken ?? 0) + 1;
			const rng = sealedRng(deps.secret, userId, ledger.runId, 'rockloot', rocksBroken);
			const { rates, derived } = stored.summary;
			const loot = rollRockLoot(rock.tier, { rates: { stone: rates.stone, coal: rates.coal }, luck: derived.luck }, rng);
			const stashed = stashIn(ledger.craft.stock, loot.stash);
			const next: TicketBank = { ...bank, rocks: rocksOf(bank).filter((r) => r.n !== rock.n), rocksBroken };
			return {
				ledger: {
					...ledger,
					bank: next,
					stats: recordRock(ledger.stats, rock.tier, stashed.stored.ing_ember_coal ?? 0),
					craft: Object.keys(stashed.stored).length > 0 ? { ...ledger.craft, stock: stashed.stock } : ledger.craft,
					granted: addTotals(ledger.granted, loot.resources),
				},
				value: {
					ok: true,
					tier: rock.tier,
					hits: need,
					need,
					accepted,
					broken: true,
					loot: { ...loot.resources, stash: stashed.stored },
					tickets: publicTickets(next, ledger.ordChest),
					serverNowSec: nowSec,
					gemsTotal: ledger.gems,
				},
			};
		},
		invVer,
	);

/**
 * One of the player's own changes to what they carry (equip, move, sell, buy ...): applied to the ledger's inventory by the same pure functions
 * the browser previews it with. Changes that swap or sell gear are refused while a fight is open (the combat is brought up to now first, so a
 * fight that already ended does not block). A sale's gold is recorded as granted, so the save that holds it passes the checks. The answer is
 * always the inventory as it stands.
 */
export const inventoryStep = (deps: ServiceDeps, userId: string, key: string, op: InventoryOp, nowMs: number): Promise<Online<InventoryReply>> =>
	onlineStep(deps, userId, key, nowMs, (ctx): { ledger: Ledger; value: InventoryReply } => {
		const ran = runCombat(ctx.ledger, ctx.env);
		const ledger = ran.ledger;
		if (op.action === 'use') {
			const used = applyUse(ledger, ctx.env, op.index);
			if (!used.ok) return { ledger, value: { ok: false, gold: 0, count: 0, inv: ledger.inv!, serverNowSec: ctx.nowSec, message: used.message } };
			return {
				ledger: used.ledger,
				value: {
					ok: true,
					gold: 0,
					count: 0,
					inv: used.ledger.inv!,
					serverNowSec: ctx.nowSec,
					buffs: used.buffs,
					...(used.shifted ? { shifted: used.shifted } : {}),
				},
			};
		}
		if (op.action === 'open') {
			const opened = applyOpen(ledger, ctx.env, op.index);
			if (!opened.ok) return { ledger, value: { ok: false, gold: 0, count: 0, inv: ledger.inv!, serverNowSec: ctx.nowSec, message: opened.message } };
			return { ledger: opened.ledger, value: { ok: true, gold: 0, count: 0, inv: opened.ledger.inv!, serverNowSec: ctx.nowSec, opened: opened.opened } };
		}
		if (op.action === 'sellResource' || op.action === 'buyResource') {
			// the merchant's resource trades (IDL-319): priced here, judged against what the last save and the rates can explain; allowed in a fight like the shop purchases
			const traded = (op.action === 'sellResource' ? sellResource : buyResource)(ledger, ctx.stored, ctx.nowSec, op.resource, op.qty);
			if (!traded.ok) return { ledger, value: { ok: false, gold: 0, count: 0, inv: ledger.inv!, serverNowSec: ctx.nowSec } };
			return { ledger: traded.ledger, value: { ok: true, gold: traded.gold, count: 0, inv: ledger.inv!, serverNowSec: ctx.nowSec } };
		}
		const refusal = (message?: string) => ({
			ledger,
			value: { ok: false, gold: 0, count: 0, inv: ledger.inv!, serverNowSec: ctx.nowSec, ...(message ? { message } : {}) },
		});
		if (op.action === 'shelf') {
			// the merchant's shelf (IDL-121): rolled, refreshed and priced here with the server's own clock; allowed in a fight like the purchases
			const stepped = shelfStep(ledger, ctx.stored, { secret: deps.secret, userId }, ctx.nowSec, op.mode);
			if (!stepped.ok) return refusal(stepped.message);
			return { ledger: stepped.ledger, value: { ok: true, gold: 0, count: 0, inv: ledger.inv!, serverNowSec: ctx.nowSec, shelf: stepped.shelf } };
		}
		if (op.action === 'buyOffer') {
			const bought = buyOffer(ledger, ctx.stored, ctx.nowSec, op.index, op.item);
			if (!bought) return refusal();
			return { ledger: bought.ledger, value: { ok: true, gold: 0, count: 0, inv: bought.inv, serverNowSec: ctx.nowSec } };
		}
		if (op.action === 'upgrade') {
			// a merchant upgrade level (IDL-121): priced from the level the server knows and recorded as spent; Pack Rat grows the server's bag at once
			const bought = buyUpgrade(ledger, ctx.stored, ctx.nowSec, op.id);
			if (!bought) return refusal();
			const slots = op.id === 'packrat2' ? MERCHANT_UPGRADES.packrat2.effectPerLevel : 0;
			const inv = growBag(ledger.inv!, slots);
			return {
				ledger: { ...bought.ledger, inv },
				value: { ok: true, gold: 0, count: 0, inv, serverNowSec: ctx.nowSec, upgrade: { id: op.id, level: bought.level, cost: bought.cost } },
			};
		}
		const blocked = needsNoFight(op) && !!ledger.combat?.fight;
		const result = blocked ? null : applyOp(ledger.inv!, op, sellContextOf(ctx.stored.core));
		if (!result || !result.ok) return refusal();
		// a shop purchase's price is worked out here and recorded as spent (IDL-121): a price the player cannot plausibly pay refuses it
		const spent = op.action === 'buyShop' ? spendGold(ledger, ctx.stored, ctx.nowSec, shopCostOf(op) ?? Infinity) : ledger;
		if (!spent) return refusal();
		const next: Ledger = { ...spent, inv: result.inv, granted: result.gold > 0 ? addTotals(spent.granted, { gold: result.gold }) : spent.granted };
		return { ledger: next, value: { ok: true, gold: result.gold, count: result.count, inv: result.inv, serverNowSec: ctx.nowSec } };
	});

/** A crafting request: queue (or do) crafts of a recipe, or claim / cancel a running batch by its slot. */
export type CraftRequest =
	| { action?: 'craft'; recipeId: string; count: number }
	| { action: 'claim'; slot: number | 'all' }
	| { action: 'cancel'; slot: number }
	| { action: 'withdraw'; id: string; qty: number }
	| { action: 'enchant'; index: number; mode: EnchantMode; affix: number };

/**
 * One crafting request (docs/plan/crafting-v0.md): `count` crafts of a recipe are queued as a timed batch (a recipe without a time is done at
 * once), or a batch is claimed (the finished crafts reach the bag or the stock, with their XP) or cancelled (the unfinished part is refunded).
 * The components come out of the ledger's stock; the browser has already paid the resources and the server counts their gold value in
 * `craft.spent`. The answer is always the bag and the crafting state as they stand.
 */
export const craftStep = (deps: ServiceDeps, userId: string, key: string, request: CraftRequest, nowMs: number): Promise<Online<CraftReply>> =>
	onlineStep(deps, userId, key, nowMs, (ctx): { ledger: Ledger; value: CraftReply } => {
		const ledger = ctx.ledger;
		// count 0 only looks: the overlay asks for the crafting state when it opens
		if ('recipeId' in request && request.count === 0)
			return { ledger, value: { ok: true, crafted: 0, inv: ledger.inv!, craft: ledger.craft, serverNowSec: ctx.nowSec } };
		// what a gear craft is rolled with: the sealing secret and the Luck and Intelligence of the last accepted save
		const env: CraftEnv = {
			secret: deps.secret,
			userId,
			luck: ctx.stored.summary.derived.luck + craftLuckBonus(prestigeOfCore(ctx.stored.core)), // Artisan's Eye (Ember shop): crafted gear only
			intelligence: ctx.stored.summary.derived.intelligence ?? 0,
			forge: craftForge(prestigeOfCore(ctx.stored.core)),
			xpPct: ctx.stored.summary.derived.idol?.craftXpPct ?? 0,
			limits: { prestige: prestigeOfCore(ctx.stored.core), gemCraft: gemCraftOf(ledger.gemShop.bought) }, // Ember shop from the last accepted save, Gem shop from the ledger
		};
		const result =
			'recipeId' in request
				? applyCraft(ledger.inv!, ledger.craft, request.recipeId, request.count, nowMs, env.xpPct, env.limits)
				: request.action === 'claim'
					? request.slot === 'all'
						? applyClaimAll(ledger.inv!, ledger.craft, nowMs, env)
						: applyClaim(ledger.inv!, ledger.craft, request.slot, nowMs, env)
					: request.action === 'withdraw'
						? applyWithdraw(ledger.inv!, ledger.craft, request.id, request.qty, nowMs)
						: request.action === 'enchant'
							? applyEnchant(ledger.inv!, ledger.craft, request.index, request.mode, request.affix, nowMs, env)
							: applyCancel(ledger.inv!, ledger.craft, request.slot, nowMs, env);
		// the browser paid the resources; the server checks they could have been paid and takes them off what it believes the player holds (a cancel gives them back) (IDL-121)
		let paidLedger = ledger;
		let paidReason: CraftReply['reason'];
		if (result.ok && 'recipeId' in request && request.count > 0) {
			const recipe = Object.prototype.hasOwnProperty.call(RECIPE_BY_ID, request.recipeId) ? RECIPE_BY_ID[request.recipeId] : undefined;
			const needs = recipe ? craftNeeds(recipe, request.count, craftCostFactor(env.limits)).resources : [];
			const spent = spendResources(ledger, ctx.stored, ctx.nowSec, needs);
			if (spent) paidLedger = spent;
			else paidReason = 'no_resources';
		} else if (result.ok && result.refund?.length) paidLedger = returnResources(ledger, result.refund);
		if (paidReason) return { ledger, value: { ok: false, reason: paidReason, crafted: 0, inv: ledger.inv!, craft: ledger.craft, serverNowSec: ctx.nowSec } };
		// the cores of a delivery (a claim) count for the Core Smith deed; a cancel or a withdraw moving pieces back does not
		const recordClaimedCores = (stats: typeof paidLedger.stats) =>
			!('recipeId' in request) && request.action === 'claim' ? recordSkillCores(stats, ledger.craft.stock, result.craft.stock) : stats;
		const value: CraftReply = {
			ok: result.ok,
			...(result.reason ? { reason: result.reason } : {}),
			crafted: result.ok ? (result.crafted ?? 0) : 0,
			...(result.ok && result.queued ? { queued: result.queued } : {}),
			...(result.ok && result.moved ? { moved: result.moved } : {}),
			...(result.ok && result.refund ? { refund: result.refund } : {}),
			inv: result.inv,
			craft: result.craft,
			serverNowSec: ctx.nowSec,
		};
		return {
			ledger: result.ok
				? {
						...paidLedger,
						inv: result.inv,
						craft: result.craft,
						stats: recordClaimedCores(recordCraftedRare(recordCraft(paidLedger.stats, result.crafted ?? 0), craftedGearAdded(ledger.inv!, result.inv))),
					}
				: ledger,
			value,
		};
	});

/**
 * The server runs the rebirth (IDL-102): from the last STORED save it checks the requirements, computes the Embers and wipes the bag, the gear
 * and the pity to the starter kit (Pack Rat kept), all in one ledger write, BEFORE the browser starts over and uploads the new run. A modified
 * client can no longer sell the old gear in the seconds before the rebirth save lands, and the save that follows is capped at exactly the
 * Embers the server computed here (`settleEmbers`). Idempotent twice over: the same key replays the same answer, and a second call for the same
 * rebirth (another key) neither wipes again nor pays again, it answers with what the first one recorded in `inv.rebirth`.
 * The browser uploads its save first, so the stored save the server judges is the one the player is looking at.
 */
/** What the player chose on the rebirth screen: keep the attribute points as they are (the rebirth's extra points are added on top) instead of handing them all back, and take the paragon points back for free. Both off is the rebirth there always was except that the paragon points stay. */
export interface RebirthOptions {
	keepAttrs: boolean;
	resetParagon: boolean;
}

export const rebirthStep = (
	deps: ServiceDeps,
	userId: string,
	key: string,
	nowMs: number,
	keep: readonly KeepRef[] = [],
	options: RebirthOptions = { keepAttrs: false, resetParagon: false },
): Promise<Online<RebirthReply>> =>
	onlineStep(deps, userId, key, nowMs, (ctx): { ledger: Ledger; value: RebirthReply } => {
		const inv = ctx.ledger.inv!;
		const judged = judgeRebirth(
			ctx.stored.summary,
			ctx.stored.core.merchantUpgrades as Record<string, number> | undefined,
			ctx.stored.core.prestige as import('@/types/game').PrestigeState | undefined,
		);
		// already run for this very rebirth: the record is the answer (the wipe and the gain happen once)
		if (judged.ok && inv.rebirth?.to === judged.to) {
			const kept = keepCandidates(inv.bag, {})
				.slice(0, inv.rebirth.kept ?? 0)
				.map((c) => c.item);
			return {
				ledger: ctx.ledger,
				value: {
					ok: true,
					to: inv.rebirth.to,
					gain: inv.rebirth.gain,
					inv,
					kept,
					...(inv.rebirth.keepAttrs ? { keepAttrs: true } : {}),
					...(ctx.ledger.paragon ? { paragon: ctx.ledger.paragon } : {}),
					serverNowSec: ctx.nowSec,
				},
			};
		}
		if (!judged.ok) return { ledger: ctx.ledger, value: { ok: false, reason: judged.reason, to: 0, gain: 0, inv, serverNowSec: ctx.nowSec } };
		// the pieces the player carries over are read from the LEDGER's own bag and gear: the request only names places
		const picked = resolveKeep(inv, keep, keepSlots(judged.to));
		if (!picked.ok) return { ledger: ctx.ledger, value: { ok: false, reason: 'bad_keep', to: 0, gain: 0, inv, serverNowSec: ctx.nowSec } };
		const wiped: Inventory = {
			...rebirthInventory(
				inv,
				upgradesWithServerLevels(ctx.stored.core.merchantUpgrades, ctx.ledger.stats.tradeSince.upgrades),
				ctx.stored.core.prestige,
				ctx.stored.core.playerClass,
				picked.items,
			),
			rebirth: {
				to: judged.to,
				gain: judged.gain,
				...(picked.items.length ? { kept: picked.items.length } : {}),
				...(options.keepAttrs ? { keepAttrs: true as const } : {}),
			},
		};
		// the paragon points go back only when the player ticked it (a rebirth keeps them otherwise); an empty record has nothing to give back
		const paragon =
			options.resetParagon && ctx.ledger.paragon && paragonSpent(ctx.ledger.paragon.spent) > 0 ? rebirthRespecParagon(ctx.ledger.paragon) : ctx.ledger.paragon;
		return {
			// a rebirth gives every attribute point back (the free respec of a rebirth): the allocation starts again, the account's one free paid respec stays as it was. The player may choose to keep them: then the allocation stays and the rebirth's extra points are simply free to spend
			ledger: {
				...ctx.ledger,
				inv: wiped,
				// the price run and the free window of the shelf start again (the shelf and the cooldown stay)
				stats: { ...ctx.ledger.stats, shelf: shelfAfterRebirth(ctx.ledger.stats.shelf) },
				buffs: clearBuffsOnRebirth(),
				attrs: options.keepAttrs ? ctx.ledger.attrs : clearedAttrs(ctx.ledger.attrs),
				paragon,
			},
			value: {
				ok: true,
				to: judged.to,
				gain: judged.gain,
				inv: wiped,
				kept: picked.items,
				...(options.keepAttrs ? { keepAttrs: true } : {}),
				...(paragon ? { paragon } : {}),
				serverNowSec: ctx.nowSec,
			},
		};
	});

/** The gem shop's answer for the ledger as it stands (the balance is always the server's). */
const gemsView = (ledger: Ledger, nowSec: number, identity: IdentityInfo | null): GemsReply => ({
	ok: true,
	gems: ledger.gems,
	daily: dailyInfo(ledger.gemShop, nowSec),
	freeRespec: !(ledger.attrs?.freeUsed ?? false),
	freeParagonRespec: !(ledger.paragon?.freeUsed ?? false),
	lastAt: ledger.gemShop.lastAt,
	bought: ledger.gemShop.bought,
	nameChangedAt: identity?.nameChangedAtSec ?? null,
	serverNowSec: nowSec,
});

/**
 * The gem shop (IDL-189, IDL-190, IDL-194): `status` only reads, `daily` claims today's bonus, `spend` buys one item of the price book (`GEM_SHOP`). All decided on the ledger under the compare-and-swap, so two browsers or a double click cannot both buy; a repeated key
 * replays the stored answer. An identity change (class, name) is charged here and left as `gemShop.pending`; {@link resolvePendingIdentity} writes it on the profile and clears it. `identity` is the profile as the caller read it (null: none).
 * A name change is checked by the caller first (rules, a name another account holds, the 30-day cooldown on the profile), so a refused change never costs anything.
 */
export const gemsStep = (
	deps: ServiceDeps,
	userId: string,
	key: string | null,
	request: GemsRequest,
	nowMs: number,
	identity: IdentityInfo | null,
	/** A reason the caller already found for refusing the purchase (a bad or taken name): answered as a refusal, nothing is charged */
	blocked: { reason: NonNullable<GemsReply['reason']>; message: string } | null = null,
): Promise<Online<GemsReply>> =>
	onlineStep(deps, userId, request.action === 'status' ? null : key, nowMs, (ctx): { ledger: Ledger; value: GemsReply } => {
		const ran = runCombat(ctx.ledger, ctx.env);
		const ledger = ran.ledger;
		const refused = (reason: GemsReply['reason'], message: string): { ledger: Ledger; value: GemsReply } => ({
			ledger,
			value: { ...gemsView(ledger, ctx.nowSec, identity), ok: false, reason, message },
		});
		if (request.action === 'status') return { ledger, value: gemsView(ledger, ctx.nowSec, identity) };
		if (request.action === 'daily') {
			const today = dailyInfo(ledger.gemShop, ctx.nowSec);
			// the last day of the ladder also opens a chest of materials, rolled from the player's income on a sealed number (one per day, so a retry cannot roll again)
			const chest =
				today.available && today.step === DAILY_BONUS_GEMS.length
					? rollDailyChest(ctx.stored.summary.rates, sealedRng(deps.secret, userId, ledger.runId, 'daily', serverDay(ctx.nowSec)))
					: [];
			const claim = claimDaily(ledger, ctx.nowSec, chest);
			if (!claim) return refused('already_claimed', "Today's bonus is already claimed.");
			return {
				ledger: claim.ledger,
				value: { ...gemsView(claim.ledger, ctx.nowSec, identity), paid: claim.gems, ...(chest.length > 0 ? { dailyChest: chest } : {}) },
			};
		}
		if (request.action === 'claim') {
			// the Claim button of the Achievements window: pays the rewards of one earned achievement, once
			const claimed = claimAchievement(ledger, request.id, nowMs);
			if (!claimed.ok)
				return refused(
					claimed.reason === 'already_claimed' ? 'already_claimed' : 'not_earned',
					claimed.reason === 'already_claimed' ? 'That reward is already claimed.' : 'That achievement is not earned yet.',
				);
			return {
				ledger: claimed.ledger,
				value: { ...gemsView(claimed.ledger, ctx.nowSec, identity), paid: claimed.gems, achievements: reportOf(claimed.ledger, [], ctx.stored.summary) },
			};
		}
		if (request.action === 'visit') {
			// a one-off event for a secret deed: recorded once, from the allowlist; the deed itself is earned by the settle that follows
			const visited = recordCuriosity(ledger, request.id);
			return { ledger: visited, value: gemsView(visited, ctx.nowSec, identity) };
		}
		if (request.action === 'claimAll') {
			// Claim all of the Hall of Deeds: every earned tier that is waiting, paid in this one request
			const claimedAll = claimAllAchievements(ledger, nowMs);
			if (!claimedAll.ok) return refused('not_earned', 'There is nothing to claim.');
			return {
				ledger: claimedAll.ledger,
				value: {
					...gemsView(claimedAll.ledger, ctx.nowSec, identity),
					paid: claimedAll.gems,
					claimedIds: claimedAll.claimed,
					achievements: reportOf(claimedAll.ledger, [], ctx.stored.summary),
				},
			};
		}
		if (!identity) return refused('no_profile', 'There is no hero to change yet.');
		if (blocked) return refused(blocked.reason, blocked.message);
		if (request.itemId === 'name_change') {
			const item = gemItemById('name_change');
			const last = identity.nameChangedAtSec;
			if (item && last !== null && ctx.nowSec - last < item.cooldownSec) return refused('cooldown', 'You can change your name once every 30 days.');
		}
		const spent = applySpend(ledger, request.itemId, request.value, {
			nowSec: ctx.nowSec,
			inFight: !!ledger.combat?.fight,
			currentClass: identity.playerClass,
			attrs: ledger.attrs ?? newAttrs(),
		});
		if (!spent.ok) return refused(spent.reason, spent.message);
		return {
			ledger: spent.ledger,
			value: {
				...gemsView(spent.ledger, ctx.nowSec, identity),
				paid: spent.paid,
				...(request.itemId === 'attr_respec' ? { attrs: spent.ledger.attrs! } : {}),
				...(request.itemId === 'paragon_respec' && spent.ledger.paragon ? { paragon: spent.ledger.paragon } : {}),
			},
		};
	});

/**
 * Finishes an identity change a purchase left pending: writes it on the profile, then clears the record, or (the name was taken a moment ago) gives the gems back. Safe to run any number of times and to run after a crash:
 * the write is idempotent and the record is only cleared once it is done. Returns what happened, so the caller can tell the player.
 */
export const resolvePendingIdentity = async (
	deps: ServiceDeps,
	identity: IdentityRepo,
	userId: string,
	nowMs: number,
): Promise<{ kind: 'none' } | { kind: 'applied'; pending: PendingIdentity; gems: number } | { kind: 'refunded'; pending: PendingIdentity; gems: number }> => {
	const done = await withLedger(
		deps,
		userId,
		nowMs,
		async (ledger): Promise<StepOutcome<{ kind: 'none' } | { kind: 'applied' | 'refunded'; pending: PendingIdentity; gems: number }>> => {
			const pending = ledger.gemShop.pending;
			if (!pending) return { ledger, result: { kind: 'none' } };
			const outcome = await identity.apply(userId, pending, nowMs / 1000);
			if (outcome === 'ok') {
				const cleared = clearPending(ledger);
				return { ledger: cleared, result: { kind: 'applied', pending, gems: cleared.gems } };
			}
			const refunded = refundPending(ledger);
			return { ledger: refunded, result: { kind: 'refunded', pending, gems: refunded.gems } };
		},
	);
	return done.kind === 'ok' ? done.result : { kind: 'none' };
};

/**
 * Attribute points (IDL-189 follow-up): `allocate` puts points into attributes up to what the level has earned (the level is worked out from the stored XP plus the XP the server paid since that save), `sync` only reads. The answer always
 * carries the allocation as it stands, so a browser whose preview was refused puts it right. Free points are never stored: they are the budget minus what is spent.
 */
export const characterStep = (
	deps: ServiceDeps,
	userId: string,
	key: string | null,
	request: CharacterRequest,
	nowMs: number,
): Promise<Online<CharacterReply>> =>
	onlineStep(deps, userId, request.action === 'sync' ? null : key, nowMs, (ctx): { ledger: Ledger; value: CharacterReply } => {
		const ledger = ctx.ledger;
		const attrs = ledger.attrs ?? newAttrs();
		const xp = (ctx.stored.core.resources as { xp?: unknown } | undefined)?.xp;
		const unseenXp = Math.max(0, (ledger.granted.xp ?? 0) - (ledger.grantedSeen.xp ?? 0));
		// the rebirths the stored save holds count too: the ledger learns a rebirth from the save that follows it, and until then it is one behind, which refused the 20 points that rebirth gave (the save pipeline and the browser already count them)
		const rebirths = Math.max(ledger.rebirths, ctx.stored.summary.rebirths);
		const budget = attributeBudget(levelOfXp((typeof xp === 'number' ? xp : 0) + unseenXp), rebirths);
		const view = (a: Attrs, ok: boolean, reason?: CharacterReply['reason']): CharacterReply => ({
			ok,
			...(reason ? { reason } : {}),
			attrs: a,
			available: Math.max(0, budget - spentOf(a.alloc)),
			serverNowSec: ctx.nowSec,
		});
		if (request.action === 'sync') return { ledger: { ...ledger, attrs }, value: view(attrs, true) };
		const result = allocatePoints(attrs, request.add, budget);
		if (!result.ok) return { ledger: { ...ledger, attrs }, value: view(attrs, false, result.reason) };
		return { ledger: { ...ledger, attrs: result.attrs }, value: view(result.attrs, true) };
	});

/**
 * Paragon points (docs/plan/paragon.md): `allocate` puts points into upgrades up to what the paragon level has earned (worked out from the stored XP plus the XP the server paid since that save, as `characterStep` does), `sync` only reads.
 * The answer always carries the record as it stands, so a browser whose preview was refused puts it right. Free points are never stored: they are the budget minus what is spent. Giving the points back is a gem shop purchase (`paragon_respec`).
 */
export const paragonStep = (deps: ServiceDeps, userId: string, key: string | null, request: ParagonRequest, nowMs: number): Promise<Online<ParagonReply>> =>
	onlineStep(deps, userId, request.action === 'sync' ? null : key, nowMs, (ctx): { ledger: Ledger; value: ParagonReply } => {
		const ledger = ctx.ledger;
		const xpStored = (ctx.stored.core.resources as { xp?: unknown } | undefined)?.xp;
		const unseenXp = Math.max(0, (ledger.granted.xp ?? 0) - (ledger.grantedSeen.xp ?? 0));
		const xp = (typeof xpStored === 'number' ? xpStored : 0) + unseenXp;
		// a record that holds more than the XP has earned (the XP was clamped lower) gives every point back
		const bonus = paragonBonusPoints(ledger.stats.claimed ?? ledger.stats.achievements);
		const paragon: Paragon = fitParagon(ledger.paragon ?? newParagon(), xp, bonus);
		const view = (p: Paragon, ok: boolean, reason?: ParagonReply['reason']): ParagonReply => ({
			ok,
			...(reason ? { reason } : {}),
			paragon: p,
			available: paragonFree(xp, p.spent, bonus),
			level: paragonBudget(xp),
			bonus,
			serverNowSec: ctx.nowSec,
		});
		if (request.action === 'sync') return { ledger: { ...ledger, paragon }, value: view(paragon, true) };
		const result = allocateParagon(paragon, request.add, paragonBudget(xp, bonus));
		if (!result.ok) return { ledger: { ...ledger, paragon }, value: view(paragon, false, result.reason) };
		return { ledger: { ...ledger, paragon: result.paragon }, value: view(result.paragon, true) };
	});

/**
 * Bestiary mastery (IDL-309): claim one tier of one monster type, or every tier waiting. Decided on the ledger's own kill counts under the compare-and-swap with an idempotency key, so a double click or a forged body pays nothing twice.
 * The answer carries the bestiary as it stands (every online answer does).
 */
export const masteryStep = (deps: ServiceDeps, userId: string, key: string, request: MasteryRequest, nowMs: number): Promise<Online<MasteryReply>> =>
	onlineStep(deps, userId, key, nowMs, (ctx): { ledger: Ledger; value: MasteryReply } => {
		const ledger = ctx.ledger;
		const view = (ok: boolean, l: Ledger, over: Partial<MasteryReply> = {}): MasteryReply => ({
			ok,
			tiers: 0,
			paid: 0,
			gems: l.gems,
			serverNowSec: ctx.nowSec,
			...over,
		});
		const done =
			request.action === 'claimAll'
				? claimAllMastery(ledger)
				: request.action === 'claimBiome'
					? claimBiomeGoal(ledger, request.biome, request.tier)
					: claimMastery(ledger, request.type, request.tier);
		if (!done.ok) {
			const message =
				done.reason === 'already_claimed'
					? 'That tier is already claimed.'
					: done.reason === 'out_of_order'
						? 'Claim the earlier tier first.'
						: 'That tier is not reached yet.';
			return { ledger, value: view(false, ledger, { reason: done.reason, message }) };
		}
		return { ledger: done.ledger, value: view(true, done.ledger, { tiers: done.tiers, paid: done.gems }) };
	});

/**
 * The Skills tab's requests (IDL-420): `sync` only reads (the report rides on every answer), `loadout` sets the slots and, optionally, Auto per slot, `unlock` spends a core of the skill's school on a shared skill. Judged on the ledger after the fight
 * has been brought up to now (a swap is refused while a fight is open), under an idempotency key like every other write.
 */
export const skillsStep = (deps: ServiceDeps, userId: string, key: string | null, request: SkillsRequest, nowMs: number): Promise<Online<SkillsReply>> =>
	onlineStep(deps, userId, request.action === 'sync' ? null : key, nowMs, (ctx): { ledger: Ledger; value: SkillsReply } => {
		const { ledger } = withCombat(ctx, undefined);
		const heroLevel = characterLevelOf(ctx.stored.core);
		const playerClass = ctx.stored.core.playerClass;
		const answer = (ok: boolean, over: Partial<SkillsReply> = {}): SkillsReply => ({ ok, serverNowSec: ctx.nowSec, ...over });
		if (request.action === 'sync') return { ledger, value: answer(true) };
		const book = ledger.stats.skillbook;
		if (request.action === 'auto') return { ledger: { ...ledger, stats: { ...ledger.stats, skillbook: setAuto(book, request.auto) } }, value: answer(true) };
		if (request.action === 'loadout') {
			const done = setLoadout(book, request.slots, request.auto ?? null, { heroLevel, playerClass, inFight: !!ledger.combat?.fight });
			if (!done.ok) return { ledger, value: answer(false, { reason: done.reason, message: SKILLS_REFUSAL_MESSAGE[done.reason] }) };
			return { ledger: { ...ledger, stats: { ...ledger.stats, skillbook: done.book } }, value: answer(true) };
		}
		if (request.action === 'break') {
			const broke = breakSkill(book, ledger.craft.stock, request.id);
			if (!broke.ok) return { ledger, value: answer(false, { reason: broke.reason, message: SKILLS_REFUSAL_MESSAGE[broke.reason] }) };
			return { ledger: { ...ledger, craft: { ...ledger.craft, stock: broke.stock }, stats: { ...ledger.stats, skillbook: broke.book } }, value: answer(true) };
		}
		const done = unlockSkill(book, ledger.craft.stock, request.id, heroLevel);
		if (!done.ok) return { ledger, value: answer(false, { reason: done.reason, message: SKILLS_REFUSAL_MESSAGE[done.reason] }) };
		return {
			ledger: { ...ledger, craft: { ...ledger.craft, stock: done.stock }, stats: { ...ledger.stats, skillbook: done.book } },
			value: answer(true),
		};
	});

export type FightRequest =
	| { action: 'sync'; since?: number }
	| { action: 'use'; command: CombatCommand; since?: number }
	| { action: 'auto'; autoBattle?: boolean; autoUse?: boolean; since?: number }
	| { action: 'dismiss'; n: number; since?: number };

/**
 * Everything the browser can ask about combat. `sync` carries the fight forward and answers; `use` is a hotkey (a potion or a skill) or a
 * click on a monster (`fight`: starts the fight against it, with auto-battle on or off) and
 * `auto` flips auto-battle or auto-use, both applied at the server's clock after the fight is brought up to date; `dismiss` takes a
 * monster off the map with no reward (and ends the fight against it).
 */
export const fightStep = (
	deps: ServiceDeps,
	userId: string,
	key: string | null,
	request: FightRequest,
	nowMs: number,
	invVer?: number,
): Promise<Online<FightReply>> =>
	onlineStep(
		deps,
		userId,
		key,
		nowMs,
		(ctx): Promise<{ ledger: Ledger; value: FightReply }> | { ledger: Ledger; value: FightReply } => {
			const reply = (ledger: Ledger, view: FightReply['combat'], accepted: boolean, queued?: QueueResult): { ledger: Ledger; value: FightReply } => ({
				ledger,
				value: {
					combat: view,
					tickets: publicTickets(ledger.bank, ledger.ordChest),
					serverNowSec: ctx.nowSec,
					gemsTotal: ledger.gems,
					accepted,
					...(queued ? { queued } : {}),
				},
			});
			if (request.action === 'dismiss') {
				const ran = runCombat(ctx.ledger, ctx.env, { ack: request.since });
				const dismissed = dismissTicket(ran.ledger, ctx.env, request.n);
				const view = combatView(
					dismissed.ledger,
					ctx.env,
					request.since ?? dismissed.ledger.combat?.eventNo ?? 0,
					ran.behind,
					secondsToNext(dismissed.ledger.bank, bankContext(ctx.stored)),
				);
				return reply(dismissed.ledger, view, dismissed.ok);
			}
			const ask =
				request.action === 'use'
					? { commands: [request.command] }
					: request.action === 'auto'
						? { autoBattle: request.autoBattle, autoUse: request.autoUse }
						: {};
			const before = ctx.ledger.combat?.eventNo ?? 0;
			const { ledger, view, queued } = withCombat(ctx, request.since, ask);
			// a hotkey is "accepted" when it did something (an event was added after the fight was brought up to date); a click on a monster, when it
			// opened a fight against that monster (an automatic engage does not count: it is another monster or was there before)
			const done = (event: { no: number; kind: string; n?: number }) =>
				event.no > before &&
				(request.action === 'use' && request.command.kind === 'fight'
					? event.kind === 'engage' && event.n === request.command.n
					: CAST_EVENT_KINDS.has(event.kind));
			// a click (or the × of the panel) that joined or left the queue is accepted too
			const accepted = request.action !== 'use' || queued === 'queued' || queued === 'removed' || (ledger.combat?.log.some(done) ?? false);
			return reply(ledger, view, accepted, queued);
		},
		invVer,
	);

/**
 * The guided tutorial's progress (`stats.tutorial`) and its starter bundles, see {@link applyTutorial}. `sync` (no key) only reads the progress; the other actions are
 * recorded under their idempotency key, and a step that is already done pays nothing again.
 */
export const tutorialStep = (
	deps: ServiceDeps,
	userId: string,
	key: string | null,
	request: TutorialRequest,
	nowMs: number,
	invVer?: number,
): Promise<Online<TutorialReply>> =>
	onlineStep(
		deps,
		userId,
		request.action === 'sync' ? null : key,
		nowMs,
		(ctx): { ledger: Ledger; value: TutorialReply } => {
			const out = applyTutorial(ctx.ledger, ctx.stored, request, ctx.nowSec);
			return { ledger: out.ledger, value: out.reply };
		},
		invVer,
	);

/**
 * The cosmetic pets, see {@link applyPets}: grants the special pet to the one configured account and answers what the account owns and which welcome letter is still to be shown; `ack` records that the letter was closed.
 * Always keyed: the grant is a write, and a repeated request gets the stored answer.
 */
export const petsStep = (
	deps: ServiceDeps,
	userId: string,
	key: string,
	request: PetsRequest,
	grantUserId: string,
	nowMs: number,
): Promise<Online<PetsReply>> =>
	onlineStep(deps, userId, key, nowMs, (ctx): { ledger: Ledger; value: PetsReply } => {
		const out = applyPets(ctx.ledger, userId, request, grantUserId);
		return { ledger: out.ledger, value: out.reply };
	});

/**
 * The Merchant's Gambling table (IDL-205, {@link gambleStep}): with a `stake`, one sealed roll whose stake is recorded as spent and whose payout as granted gold; without one, only where the table stands (a look, not written).
 * A roll is keyed: a repeated key gets the stored answer, never a second roll.
 */
export const gambleRequest = (
	deps: ServiceDeps,
	userId: string,
	key: string | null,
	stake: number | undefined,
	nowMs: number,
	invVer?: number,
): Promise<Online<GambleReply>> =>
	onlineStep(
		deps,
		userId,
		stake === undefined ? null : key,
		nowMs,
		(ctx): { ledger: Ledger; value: GambleReply } => {
			const base = { serverNowSec: ctx.nowSec, gemsTotal: ctx.ledger.gems };
			if (stake === undefined) return { ledger: ctx.ledger, value: { ok: true, status: gambleStatus(ctx.ledger, ctx.stored, ctx.nowSec), ...base } };
			const rolled = gambleStep(ctx.ledger, ctx.stored, { secret: deps.secret, userId }, ctx.nowSec, stake);
			return rolled.ok
				? {
						ledger: rolled.ledger,
						value: {
							ok: true,
							outcome: rolled.outcome,
							stake: rolled.stake,
							payout: rolled.payout,
							reels: rolled.reels,
							prize: rolled.prize,
							status: rolled.status,
							...base,
						},
					}
				: { ledger: rolled.ledger, value: { ok: false, reason: rolled.reason, status: rolled.status, ...base } };
		},
		invVer,
	);
