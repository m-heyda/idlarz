import test from 'node:test';
import assert from 'node:assert/strict';
import { api, growTo, rebirthReadyGame, store } from '../helpers';
import { memoryLedgers, withLooseRebirths } from '../builders';
import { pickPersisted, type PersistedGame } from '../../src/lib/sanitizeSave';
import { encodeSave } from '../../src/lib/saveFormat';
import { acceptSave, type SaveRepo, type StatsRow, type StoredSave, type WorldPart } from '../../src/lib/cloudSave/pipeline';
import { startNewGame, type ServiceDeps } from '../../src/lib/offline/service';
import { fightStep, inventoryStep, redeemChest, syncTickets, type Online } from '../../src/lib/offline/online';
import { applyOp, bagCountOf, inventoryFromCore, parseOp, sellJunkRule, stampInventory } from '../../src/lib/offline/inventory';
import { countJunk, isJunk } from '../../src/lib/loot/junk';
import { addDrop, emptyBag } from '../../src/lib/inventory';
import { plainItem, sellValueOf } from '../../src/lib/itemInstance';
import { sellPayout } from '../../src/utils/game/merchant';
import { MERCHANT_GOODS, MERCHANT_UPGRADES } from '../../src/config/merchant';
import { merchantUpgradeCost } from '../../src/utils/game/merchant';
import { refreshCost, shopPriceOf } from '../../src/lib/merchant';
import { TRADE_RECORD_MAX_AGE_SEC, TRADE_SLACK, TRADE_SLACK_UNITS } from '../../src/lib/offline/trade';
import { ITEM_CATALOG, LOOT_PROFILES } from '../../src/catalog';
import type { Inventory } from '../../src/lib/offline/types';
import type { BagSlot } from '../../src/types/game';

// The ledger owns the bag, the gear, the pity and the auto-sell filter: an upload cannot change them, and the player's own changes are
// operations the server applies (/api/inventory).

const memory = () => {
	const rows = new Map<string, StoredSave>();
	const worlds = new Map<string, WorldPart>();
	const stats = new Map<string, StatsRow>();
	const saves: SaveRepo = {
		load: async (id, options) => {
			const row = rows.get(id);
			if (!row) return null;
			return options?.world ? { ...row, world: worlds.get(id) } : { ...row };
		},
		commit: async (id, baseRev, save, world, st) => {
			const current = rows.get(id);
			if (baseRev === 0 ? !!current : current?.rev !== baseRev) return false;
			rows.set(id, save);
			if (world) worlds.set(id, world);
			stats.set(id, st);
			return true;
		},
		remove: async (id) => {
			rows.delete(id);
			worlds.delete(id);
		},
		archive: async () => undefined,
		pin: async () => undefined,
	};
	const { ledgers, ledgerRepo } = memoryLedgers();
	const deps: ServiceDeps = { saves, ledgers: ledgerRepo, secret: 'test-secret-test-secret' };
	return { saves, ledgerRepo, ledgers, rows, deps };
};

const game = (): PersistedGame => {
	api().resetGame();
	growTo(60);
	api().tick(1000);
	store.setState({ playSeconds: 1000, resources: { ...api().resources, gold: 100, wood: 0, stone: 0, coal: 0, food: 0, hide: 0 } } as never);
	return structuredClone(pickPersisted(api()));
};
/** A loot table that keeps a bad-luck counter (the only keys a save may hold in `lootPity`) */
const PITY_KEY = Object.values(LOOT_PROFILES).flatMap((profile) =>
	profile.bonusTables.filter((table) => table.pity).map((table) => `${profile.id}:${table.id}`),
)[0];
const T0 = 1_800_000_000_000;
const MIN = 60_000;
const save = (m: ReturnType<typeof memory>, id: string, state: PersistedGame, baseRev: number, at: number) =>
	acceptSave(m.saves, id, 'Zoë', encodeSave(state), baseRev, at, false, m.ledgerRepo);
const ok = <T>(out: Online<T>): T => {
	assert.equal(out.kind, 'ok', JSON.stringify(out));
	return (out as { kind: 'ok'; value: T }).value;
};

/** A player with a saved game and a ledger (the first online request creates it, seeded from the save). */
const player = async (state = game(), id = 'u1') => {
	const m = memory();
	await save(m, id, state, 0, T0);
	return { m, id, inv: () => m.ledgers.get(id)!.inv! };
};
/** The player stays around for `minutes`: the game asks the server every ten minutes or so, which keeps "last seen" fresh. */
const stay = async (p: Awaited<ReturnType<typeof player>>, minutes: number) => {
	for (let t = 10; t <= minutes; t += 10) ok(await syncTickets(p.m.deps, p.id, T0 + t * MIN));
};
let keyNo = 0;
const key = () => `inv-key-${String(++keyNo).padStart(6, '0')}`;
const op = async (p: Awaited<ReturnType<typeof player>>, body: Record<string, unknown>, at = T0 + MIN) => {
	const parsed = parseOp(body);
	assert.ok(parsed, JSON.stringify(body));
	return ok(await inventoryStep(p.m.deps, p.id, key(), parsed!, at));
};
const bag = (...slots: BagSlot[]): BagSlot[] => {
	const out = emptyBag();
	slots.forEach((slot, i) => (out[i] = slot));
	return out;
};

// ---------------------------------------------------------------------------------------------------- the ledger owns it

test("a save seeds the ledger's inventory the first time, and the answer to an online call carries it when the browser's version is not the current one", async () => {
	const p = await player();
	assert.equal(p.m.ledgers.get(p.id)!.inv?.ver, 1, 'the first save seeds it');
	const first = ok(await syncTickets(p.m.deps, p.id, T0 + MIN));
	assert.ok(first.inv, 'a browser that knows no version is sent the inventory');
	assert.deepEqual(first.inv!.equipment, inventoryFromCore(p.m.rows.get(p.id)!.core).equipment);
	const same = ok(await syncTickets(p.m.deps, p.id, T0 + 2 * MIN, undefined, first.inv!.ver));
	assert.equal(same.inv, undefined, 'the same version: nothing to send');
});

test("an uploaded save cannot change the bag, the gear, the pity or the auto-sell filter: the stored copy carries the ledger's", async () => {
	const state = game();
	const p = await player(state);
	const real = structuredClone(p.inv());
	const forged: PersistedGame = {
		...state,
		playSeconds: state.playSeconds + 120,
		equipment: { ...state.equipment, head: plainItem('obsidian_helm'), chest: plainItem('obsidian_cuirass') },
		bag: addDrop(state.bag, { kind: 'gear', item: plainItem('obsidian_blade') }).bag,
		lootPity: { [PITY_KEY]: 3 },
		autoSellUpTo: 'uncommon',
	};
	const out = await save(p.m, p.id, forged, 1, T0 + 2 * MIN);
	assert.equal(out.kind, 'ok');
	const stored = p.m.rows.get(p.id)!.core as Record<string, unknown>;
	assert.deepEqual(stored.equipment, real.equipment);
	assert.deepEqual(stored.bag, real.bag);
	assert.deepEqual(stored.lootPity, real.lootPity);
	assert.equal(stored.autoSellUpTo ?? null, real.autoSellUpTo);
	assert.deepEqual(p.inv(), real, 'and the ledger did not move');
});

test("the summary is worked out from the ledger's gear: a set claimed in an upload gives no bonus", async () => {
	const state = game();
	const p = await player(state);
	const before = p.m.rows.get(p.id)!.summary;
	const set = ['head', 'shoulder', 'chest', 'hands', 'legs', 'feet', 'neck', 'cape', 'ring1', 'ring2', 'charm'] as const;
	const ids = [
		'obsidian_helm',
		'obsidian_pauldrons',
		'obsidian_cuirass',
		'obsidian_gauntlets',
		'obsidian_greaves',
		'obsidian_sabatons',
		'obsidian_pendant',
		'obsidian_cloak',
		'obsidian_ring',
		'obsidian_ring',
		'obsidian_charm',
	];
	const equipment = { ...state.equipment, ...Object.fromEntries(set.map((slot, i) => [slot, plainItem(ids[i])])) };
	await save(p.m, p.id, { ...state, playSeconds: state.playSeconds + 120, equipment }, 1, T0 + 2 * MIN);
	const after = p.m.rows.get(p.id)!.summary;
	assert.equal(after.xpGainPct, before.xpGainPct, 'no Obsidian XP bonus');
	assert.equal(after.derived.killRewardPct ?? 0, 0);
});

test("a New Game starts the ledger's inventory again from the new game; a rebirth wipes it to the starter kit (switch off: this save skips /api/rebirth)", () =>
	withLooseRebirths(async () => {
		const state = rebirthReadyGame();
		const p = await player(state);
		const worn = { ...p.inv().equipment, head: plainItem('steel_helm') };
		p.m.ledgers.set(p.id, { ...p.m.ledgers.get(p.id)!, inv: { ...p.inv(), equipment: worn, ver: 5 } });
		// a rebirth (more rebirths in the save): the gear and the bag are wiped, even though the upload still carried them
		const reborn: PersistedGame = {
			...state,
			playSeconds: state.playSeconds + 120,
			prestige: {
				...state.prestige,
				rebirths: state.prestige.rebirths + 1,
				legacyPoints: state.prestige.legacyPoints + 5,
				legacyEarned: state.prestige.legacyEarned + 5,
			},
		};
		const rebirth = await save(p.m, p.id, reborn, 1, T0 + 2 * MIN);
		assert.equal(rebirth.kind, 'ok', JSON.stringify(rebirth));
		assert.equal(p.inv().equipment.head, undefined, 'the worn helm is gone');
		assert.equal(p.inv().equipment.mainHand?.base, 'wooden_sword');
		assert.ok(p.inv().ver > 5, 'a newer inventory, so the browser takes it');
		// a New Game (the play time of the same run goes back): the new game's own starter kit
		api().resetGame();
		const fresh = structuredClone(pickPersisted(api()));
		const restarted = await save(p.m, p.id, { ...fresh, prestige: reborn.prestige }, 2, T0 + 3 * MIN);
		assert.equal(restarted.kind, 'ok', JSON.stringify(restarted));
		assert.equal(p.inv().equipment.head, undefined);
		assert.equal(p.inv().equipment.mainHand?.base, 'wooden_sword');
	}));

test('a bag grows with the Pack Rat level of the save and never shrinks', async () => {
	const state = game();
	const p = await player(state);
	const size = p.inv().bag.length;
	await save(
		p.m,
		p.id,
		{
			...state,
			playSeconds: state.playSeconds + 120,
			merchantUpgrades: { ...state.merchantUpgrades, packrat: 2 },
			bag: [...state.bag, ...Array.from({ length: 16 }, () => null)],
		},
		1,
		T0 + 2 * MIN,
	);
	ok(await syncTickets(p.m.deps, p.id, T0 + 3 * MIN));
	assert.equal(p.inv().bag.length, size + 16);
	const stamped = stampInventory(state, { ...p.inv(), bag: p.inv().bag.slice(0, size) });
	assert.ok(stamped.bag.length >= size, 'padded to what the save is entitled to, never cut');
});

// ---------------------------------------------------------------------------------------------------- the player's operations

test("equip, unequip, move, organize and discard change the ledger's inventory and bump its version; the answer is the inventory", async () => {
	const p = await player();
	ok(await syncTickets(p.m.deps, p.id, T0 + MIN)); // seeds nothing new: the ledger exists
	const seeded: Inventory = { ...p.inv(), bag: bag({ item: plainItem('steel_helm') }, { id: 'potion_minor', qty: 2 }, { item: plainItem('steel_mace') }) };
	p.m.ledgers.set(p.id, { ...p.m.ledgers.get(p.id)!, inv: seeded });
	const v0 = seeded.ver;

	const equipped = await op(p, { action: 'equip', index: 0 });
	assert.equal(equipped.ok, true);
	assert.equal(equipped.inv.equipment.head?.base, 'steel_helm');
	assert.equal(equipped.inv.bag[0], null);
	assert.ok(equipped.inv.ver > v0);

	const moved = await op(p, { action: 'move', from: 1, to: 5 });
	assert.deepEqual(moved.inv.bag[5], { id: 'potion_minor', qty: 2 });

	const discarded = await op(p, { action: 'discard', index: 5, qty: 1 });
	assert.deepEqual(discarded.inv.bag[5], { id: 'potion_minor', qty: 1 });

	const tidy = await op(p, { action: 'organize' });
	assert.ok(tidy.ok);

	const off = await op(p, { action: 'unequip', slot: 'head' });
	assert.equal(off.inv.equipment.head, undefined);
	assert.equal(bagCountOf(off.inv, 'potion_minor'), 1);
	assert.deepEqual(p.inv(), off.inv, 'what was answered is what the ledger holds');
});

test("a sale pays the server's price (Haggler from the save) and records the gold as granted, so the save that holds it passes", async () => {
	const state: PersistedGame = { ...game() };
	state.merchantUpgrades = { ...state.merchantUpgrades, haggler: 3 };
	const p = await player(state);
	const sword = plainItem('steel_mace');
	p.m.ledgers.set(p.id, { ...p.m.ledgers.get(p.id)!, inv: { ...p.inv(), bag: bag({ item: sword }, { id: 'potion_minor', qty: 3 }) } });
	const grantedBefore = p.m.ledgers.get(p.id)!.granted.gold;

	const sold = await op(p, { action: 'sell', index: 0 });
	assert.equal(sold.ok, true);
	assert.equal(sold.gold, sellPayout(sellValueOf(sword), 1, { merchantUpgrades: { haggler: 3 } }));
	assert.equal(sold.inv.bag[0], null);
	assert.equal(p.m.ledgers.get(p.id)!.granted.gold, grantedBefore + sold.gold);

	const potions = await op(p, { action: 'sell', index: 1, qty: 2 });
	assert.equal(potions.count, 2);
	assert.deepEqual(potions.inv.bag[1], { id: 'potion_minor', qty: 1 });
	const nothing = await op(p, { action: 'sell', index: 7 });
	assert.deepEqual([nothing.ok, nothing.gold], [false, 0], 'an empty slot sells nothing');
	const tooMany = await op(p, { action: 'sell', index: 1, qty: 5 });
	assert.equal(tooMany.ok, false);
});

test("sellJunk sells the gear up to a rarity and leaves potions and better gear; the auto-sell filter is the ledger's too", async () => {
	const p = await player();
	const rare = { ...plainItem('steel_mace'), rarity: 'rare' as const };
	p.m.ledgers.set(p.id, {
		...p.m.ledgers.get(p.id)!,
		inv: { ...p.inv(), bag: bag({ item: plainItem('steel_helm') }, { item: rare }, { id: 'potion_minor', qty: 1 }, { item: plainItem('steel_cuirass') }) },
	});
	const junk = await op(p, { action: 'sellJunk', maxRarity: 'uncommon' });
	assert.equal(junk.count, 2);
	assert.ok(junk.gold > 0);
	assert.ok(junk.inv.bag.some((slot) => slot && 'item' in slot && slot.item.rarity === 'rare'));
	assert.deepEqual(junk.inv.bag[2], { id: 'potion_minor', qty: 1 });
	assert.equal((await op(p, { action: 'sellJunk', maxRarity: 'mythic' })).ok, false, 'an unknown rarity');

	const auto = await op(p, { action: 'autoSell', rarity: 'common' });
	assert.equal(auto.inv.autoSellUpTo, 'common');
	assert.equal(p.inv().autoSellUpTo, 'common');
	assert.equal((await op(p, { action: 'autoSell', rarity: null })).inv.autoSellUpTo, null);
});

test("purchases add to the ledger's bag: shop items and an offered piece; a full bag refuses, an invalid piece refuses", async () => {
	const p = await player();
	const bought = await op(p, { action: 'buyShop', id: 'potion_minor', qty: 3 });
	assert.equal(bought.ok, true);
	assert.equal(bagCountOf(bought.inv, 'potion_minor'), bagCountOf(p.m.ledgers.get(p.id)!.inv!, 'potion_minor'));
	assert.equal((await op(p, { action: 'buyShop', id: 'steel_helm', qty: 1 })).ok, false, 'not on the shelf');
	assert.equal((await op(p, { action: 'buyShop', id: 'potion_minor', qty: 0 })).ok, false);

	// a piece of the shelf is bought from the server's own shelf (IDL-121, see the shelf tests below)
	await op(p, { action: 'shelf', mode: 'rotate' });
	const offer = p.m.ledgers.get(p.id)!.stats.shelf!.offers[0];
	p.m.ledgers.set(p.id, { ...p.m.ledgers.get(p.id)!, inv: { ...p.inv(), bag: emptyBag().map(() => ({ item: plainItem('wooden_sword') })) } });
	assert.equal((await op(p, { action: 'buyOffer', index: 0, item: offer })).ok, false, 'a full bag');
});

test('changes that swap or sell gear are refused while a fight is open, purchases and the filter are not; the same key replays the answer', async () => {
	const p = await player();
	const sync = ok(await fightStep(p.m.deps, p.id, null, { action: 'sync' }, T0 + MIN));
	assert.equal(sync.accepted, true);
	// a fight is open on the server (a rat, engaged by a click)
	await stay(p, 30);
	const ticketMs = T0 + 31 * MIN;
	const view = ok(await syncTickets(p.m.deps, p.id, ticketMs));
	const rat = view.tickets.monsters[0];
	assert.ok(rat, 'a rat has appeared');
	const opened = ok(await fightStep(p.m.deps, p.id, key(), { action: 'use', command: { kind: 'fight', n: rat.n } }, ticketMs + 1000));
	assert.ok(opened.combat.fight, 'the fight is open');
	const seeded = { ...p.inv(), bag: bag({ item: plainItem('steel_helm') }, { item: plainItem('steel_mace') }) };
	p.m.ledgers.set(p.id, { ...p.m.ledgers.get(p.id)!, inv: seeded });

	const blocked = await op(p, { action: 'equip', index: 0 }, ticketMs + 2000);
	assert.equal(blocked.ok, false, 'not during a fight');
	assert.equal((await op(p, { action: 'sell', index: 1 }, ticketMs + 2000)).ok, false);
	assert.equal((await op(p, { action: 'buyShop', id: 'potion_minor', qty: 1 }, ticketMs + 2000)).ok, true, 'a potion can be bought mid-fight');
	assert.equal((await op(p, { action: 'autoSell', rarity: 'common' }, ticketMs + 2000)).ok, true);

	const sameKey = key();
	const first = ok(await inventoryStep(p.m.deps, p.id, sameKey, { action: 'buyShop', id: 'potion_minor', qty: 1 }, ticketMs + 3000));
	const again = ok(await inventoryStep(p.m.deps, p.id, sameKey, { action: 'buyShop', id: 'potion_minor', qty: 1 }, ticketMs + 4000));
	assert.deepEqual(again, first, 'a lost answer is replayed, never done twice');
});

test('an operation that is not one is not parsed', () => {
	for (const body of [
		{},
		{ action: 'steal' },
		{ action: 'equip' },
		{ action: 'equip', index: 1.5 },
		{ action: 'unequip', slot: 'wings' },
		{ action: 'sell', index: 1, qty: 'x' },
		{ action: 'move', from: 1 },
		{ action: 'autoSell', rarity: 4 },
		{ action: 'buyOffer' },
	]) {
		assert.equal(parseOp(body), null, JSON.stringify(body));
	}
	assert.deepEqual(parseOp({ action: 'sell', index: 2, qty: 3 }), { action: 'sell', index: 2, qty: 3 });
});

test('applyOp leaves the inventory untouched when it refuses', () => {
	const inv: Inventory = { ver: 3, bag: bag({ item: plainItem('wooden_sword') }), equipment: {}, lootPity: {}, autoSellUpTo: null };
	const frozen = structuredClone(inv);
	for (const refused of [
		{ action: 'equip', index: 9 },
		{ action: 'move', from: 0, to: 0 },
		{ action: 'discard', index: 3 },
		{ action: 'unequip', slot: 'head' },
	] as const) {
		const result = applyOp(inv, refused, {});
		assert.equal(result.ok, false);
		assert.deepEqual(result.inv, frozen);
	}
});

// ---------------------------------------------------------------------------------------------------- what the server does with drops

test("a chest's item goes into the ledger's bag (or the auto-sell filter), and the gold of what it sold is granted", async () => {
	const p = await player();
	await stay(p, 30);
	const listed = ok(await syncTickets(p.m.deps, p.id, T0 + 31 * MIN)).tickets.chests;
	assert.ok(listed.length > 0);
	let items = 0;
	for (const [i, spot] of listed.entries()) {
		const before = p.inv().bag.filter(Boolean).length;
		const result = ok(await redeemChest(p.m.deps, p.id, key(), spot, T0 + 31 * MIN + i * 1000));
		if (result.ok && result.loot.kind === 'item') {
			items++;
			assert.ok(p.inv().bag.filter(Boolean).length > before || (result.received?.autoSold.count ?? 0) > 0 || (result.received?.convertedGold ?? 0) > 0);
		}
	}
	assert.ok(items >= 0);
});

test('every chest also holds junk materials: they are in the answer and in the ledger bag', async () => {
	const p = await player();
	await stay(p, 30);
	const listed = ok(await syncTickets(p.m.deps, p.id, T0 + 31 * MIN)).tickets.chests;
	assert.ok(listed.length > 0);
	const result = ok(await redeemChest(p.m.deps, p.id, key(), listed[0], T0 + 31 * MIN));
	assert.ok(result.ok);
	if (!result.ok) return;
	assert.ok(result.junk && result.junk.length >= 1, 'junk rides along');
	for (const drop of result.junk!) {
		assert.equal(drop.kind, 'consumable');
		assert.ok(drop.kind === 'consumable' && ITEM_CATALOG[drop.id].junk);
	}
	const held = p.inv().bag.reduce((n, slot) => n + (slot && 'id' in slot && ITEM_CATALOG[slot.id].junk ? slot.qty : 0), 0);
	assert.ok(held >= 1, 'and in the bag');
});

// ---------------------------------------------------------------------------------------------------- the use operation (IDL-155)

ITEM_CATALOG.t_might = {
	...ITEM_CATALOG.potion_minor,
	id: 't_might',
	name: 'Test Might',
	effects: [{ kind: 'buff', family: 'might', stat: 'damagePct', amount: 10, durationSec: 120 }],
};
ITEM_CATALOG.t_haste = {
	...ITEM_CATALOG.potion_minor,
	id: 't_haste',
	name: 'Test Haste',
	effects: [{ kind: 'buff', family: 'haste', stat: 'atkSpeedPct', amount: 8, durationSec: 120 }],
};

const withBag = (p: Awaited<ReturnType<typeof player>>, ...slots: BagSlot[]) =>
	p.m.ledgers.set(p.id, { ...p.m.ledgers.get(p.id)!, inv: { ...p.inv(), bag: bag(...slots) } });
const potionsLeft = (p: Awaited<ReturnType<typeof player>>, id: string) => bagCountOf(p.inv(), id);

test('use: the potion leaves the bag and the buff is recorded in one write; a replayed key consumes once', async () => {
	const p = await player();
	withBag(p, { id: 't_might', qty: 3 });
	const sameKey = key();
	const parsed = parseOp({ action: 'use', index: 0 })!;
	const first = ok(await inventoryStep(p.m.deps, p.id, sameKey, parsed, T0 + MIN));
	assert.equal(first.ok, true);
	assert.equal(potionsLeft(p, 't_might'), 2);
	assert.equal(first.buffs?.length, 1);
	assert.equal(first.buffs![0].untilSec, (T0 + MIN) / 1000 + 120);
	assert.deepEqual(p.m.ledgers.get(p.id)!.buffs, first.buffs);
	const replay = ok(await inventoryStep(p.m.deps, p.id, sameKey, parsed, T0 + 2 * MIN));
	assert.deepEqual(replay, first, 'the stored answer comes back');
	assert.equal(potionsLeft(p, 't_might'), 2, 'consumed once');
	assert.equal(p.m.ledgers.get(p.id)!.buffs.length, 1);
});

test('use: a sixth family is refused with a message and nothing is consumed; a refresh and a buff expiring still work', async () => {
	const p = await player();
	withBag(p, { id: 't_might', qty: 2 }, { id: 't_haste', qty: 1 });
	const at = T0 + MIN;
	const sec = at / 1000;
	const five = [
		{ family: 'ironskin', stat: 'armorPct', amount: 5, untilSec: sec + 500 },
		{ family: 'keenEye', stat: 'critChance', amount: 5, untilSec: sec + 500 },
		{ family: 'fortitude', stat: 'maxHpPct', amount: 5, untilSec: sec + 500 },
		{ family: 'warding', stat: 'dodge', amount: 5, untilSec: sec + 500 },
		{ family: 'haste', stat: 'atkSpeedPct', amount: 5, untilSec: sec + 500 },
	] as const;
	p.m.ledgers.set(p.id, { ...p.m.ledgers.get(p.id)!, buffs: [...five] });
	const refused = await op(p, { action: 'use', index: 0 }, at);
	assert.equal(refused.ok, false);
	assert.match(refused.message ?? '', /Only 5/);
	assert.equal(potionsLeft(p, 't_might'), 2, 'nothing consumed');
	// haste is running: another haste potion refreshes it even at five
	const refreshed = await op(p, { action: 'use', index: 1 }, at);
	assert.equal(refreshed.ok, true);
	assert.equal(refreshed.buffs!.length, 5);
	assert.equal(refreshed.buffs!.find((b) => b.family === 'haste')!.untilSec, sec + 120 > sec + 500 ? sec + 120 : sec + 500, 'the longer one wins');
	// 600 s later the old ones are over: a sixth is no longer a sixth
	const later = await op(p, { action: 'use', index: 0 }, at + 600_000);
	assert.equal(later.ok, true);
	assert.deepEqual(
		later.buffs!.map((b) => b.family),
		['might'],
	);
});

test('use: a slot that is not a potion, and an out-of-range slot, are refused', async () => {
	const p = await player();
	withBag(p, { item: plainItem('steel_helm') });
	assert.equal((await op(p, { action: 'use', index: 0 })).ok, false);
	assert.equal((await op(p, { action: 'use', index: 20 })).ok, false);
});

test('use: an instant potion (mana) fills the pool through the same op, in the same write that takes it from the bag', async () => {
	const p = await player();
	ok(await syncTickets(p.m.deps, p.id, T0 + MIN));
	withBag(p, { id: 'potion_mana', qty: 1 });
	const ledger = p.m.ledgers.get(p.id)!;
	assert.ok(ledger.combat, 'the first combat request seeded the record');
	p.m.ledgers.set(p.id, { ...ledger, combat: { ...ledger.combat!, mp: 0 } });
	const reply = await op(p, { action: 'use', index: 0 }, T0 + MIN);
	assert.equal(reply.ok, true, reply.message);
	assert.ok(p.m.ledgers.get(p.id)!.combat!.mp > 0, 'mana restored');
	assert.equal(potionsLeft(p, 'potion_mana'), 0);
	assert.deepEqual(p.m.ledgers.get(p.id)!.buffs, [], 'no buff for an instant potion');
});

// IDL-311: the junk rule is one function that says no to everything today, so the button sells nothing until the rule exists

test('sellJunk with the junk rule sells nothing today, and exactly the flagged gear once the rule says so (Haggler paid)', async () => {
	const p = await player();
	const rare = { ...plainItem('steel_mace'), rarity: 'rare' as const };
	const slots = bag({ item: plainItem('steel_helm') }, { item: rare }, { id: 'potion_minor', qty: 1 }, { item: plainItem('steel_cuirass') });
	p.m.ledgers.set(p.id, { ...p.m.ledgers.get(p.id)!, inv: { ...p.inv(), bag: slots } });
	assert.equal(isJunk(plainItem('steel_helm')), false, 'nothing is junk yet');
	const none = await op(p, { action: 'sellJunk', rule: 'junk' });
	assert.equal(none.ok, false);
	assert.equal(none.count, 0);
	assert.deepEqual(p.inv().bag, slots, 'the bag is untouched');
	assert.equal(countJunk(slots), 0);

	// flipping the rule in a fixture: only the flagged pieces go, potions and unflagged gear stay, and the payout is the normal sale payout
	const inv = { ...p.inv(), bag: slots };
	const ctx = { merchantUpgrades: {}, prestige: { rebirths: 0, legacyPoints: 0, legacyEarned: 0 } } as unknown as Parameters<typeof sellJunkRule>[1];
	const flagged = (item: { rarity: string }) => item.rarity === 'rare';
	assert.equal(countJunk(slots, flagged), 1);
	const sold = sellJunkRule(inv, ctx, flagged);
	assert.equal(sold.ok, true);
	assert.equal(sold.count, 1);
	assert.equal(sold.gold, sellPayout(sellValueOf(rare), 1, ctx));
	assert.deepEqual(sold.inv.bag[2], { id: 'potion_minor', qty: 1 });
	assert.equal(sold.inv.bag.filter((slot) => slot && 'item' in slot).length, 2);
	assert.deepEqual(parseOp({ action: 'sellJunk', rule: 'junk' }), { action: 'sellJunk', rule: 'junk' });
	assert.deepEqual(parseOp({ action: 'sellJunk', maxRarity: 'common' }), { action: 'sellJunk', maxRarity: 'common' });
	assert.equal(parseOp({ action: 'sellJunk' }), null);
});

// IDL-319: the merchant's resource trades are priced and judged by the server

const stocked = (): PersistedGame => {
	const base = game();
	return { ...base, resources: { ...base.resources, wood: 1000, stone: 50, gold: 500 } } as PersistedGame;
};

test('a resource sale is paid by the server price, recorded as granted, counted for Market Day and remembered until the next save', async () => {
	const p = await player(stocked());
	const before = p.m.ledgers.get(p.id)!;
	const sold = await op(p, { action: 'sellResource', resource: 'wood', qty: 400 });
	assert.equal(sold.ok, true);
	assert.ok(sold.gold > 0);
	const after = p.m.ledgers.get(p.id)!;
	assert.equal(after.granted.gold, before.granted.gold + sold.gold, 'the gold is recorded as granted so the save that holds it passes');
	assert.deepEqual([after.stats.unitsSold, after.stats.goldFromSales], [400, sold.gold]);
	assert.deepEqual(after.stats.tradeSince.sold, { wood: 400 });
	// what is left of the stock can still be sold, what was never there cannot
	assert.equal((await op(p, { action: 'sellResource', resource: 'wood', qty: 500 })).ok, true);
	assert.equal((await op(p, { action: 'sellResource', resource: 'wood', qty: 1e6 })).ok, false, 'more than the stock can explain');
});

test('a sale the save cannot explain, a resource the merchant does not buy, and bad numbers are refused with nothing changed', async () => {
	const p = await player(stocked());
	const ledger = p.m.ledgers.get(p.id)!;
	assert.equal((await op(p, { action: 'sellResource', resource: 'wood', qty: 1e9 })).ok, false);
	assert.equal((await op(p, { action: 'sellResource', resource: 'gold', qty: 10 })).ok, false, 'gold is not sold');
	assert.equal((await op(p, { action: 'sellResource', resource: 'xp', qty: 10 })).ok, false);
	assert.equal((await op(p, { action: 'sellResource', resource: 'wood', qty: 0 })).ok, false);
	assert.equal((await op(p, { action: 'sellResource', resource: 'wood', qty: -5 })).ok, false);
	assert.equal(parseOp({ action: 'sellResource', resource: 'wood', qty: Number.NaN }), null);
	assert.equal(parseOp({ action: 'sellResource', resource: 'wood' }), null);
	assert.deepEqual(p.m.ledgers.get(p.id)!.granted, ledger.granted);
	assert.equal(p.m.ledgers.get(p.id)!.stats.unitsSold, 0);
});

test('an accepted save absorbs the trades since the one before it, so the same stock is not counted twice', async () => {
	const p = await player(stocked());
	await op(p, { action: 'sellResource', resource: 'wood', qty: 900 });
	assert.deepEqual(p.m.ledgers.get(p.id)!.stats.tradeSince.sold, { wood: 900 });
	// the browser's next save holds 100 wood and the gold of the sale
	const next = stocked();
	const state = { ...next, resources: { ...next.resources, wood: 100, gold: 500 + 900 } } as PersistedGame;
	const rev = p.m.rows.get(p.id)!.rev;
	const saved = await save(p.m, p.id, state, rev, T0 + 2 * MIN);
	assert.equal(saved.kind, 'ok', JSON.stringify(saved));
	assert.deepEqual(p.m.ledgers.get(p.id)!.stats.tradeSince, { sold: {}, boughtGold: 0 }, 'the save absorbed them');
	assert.equal((await op(p, { action: 'sellResource', resource: 'wood', qty: 90 }, T0 + 3 * MIN)).ok, true);
	assert.equal((await op(p, { action: 'sellResource', resource: 'wood', qty: 1e6 }, T0 + 3 * MIN)).ok, false);
});

test('a purchase is granted by the server when the gold can be explained, and refused when it cannot', async () => {
	const p = await player(stocked());
	const before = p.m.ledgers.get(p.id)!;
	const bought = await op(p, { action: 'buyResource', resource: 'wood', qty: 20 });
	assert.equal(bought.ok, true);
	assert.equal(bought.gold, 0, 'the cost is paid in the browser');
	const after = p.m.ledgers.get(p.id)!;
	assert.equal(after.granted.wood, before.granted.wood + 20);
	assert.ok(after.stats.tradeSince.boughtGold > 0);
	assert.equal((await op(p, { action: 'buyResource', resource: 'wood', qty: 5_000_000 })).ok, false, 'a price far beyond the purse');
	assert.equal((await op(p, { action: 'buyResource', resource: 'gold', qty: 5 })).ok, false, 'not for sale');
	assert.equal(parseOp({ action: 'buyResource', resource: 'wood', qty: 1.5 }), null, 'whole units only');
});

// Review fixes for IDL-319 and IDL-307

test('trades since the save come off after the slack, so repeated small sales cannot each get a fresh allowance', async () => {
	const p = await player(stocked());
	const wood = (p.m.rows.get(p.id)!.summary.rates as unknown as Record<string, number>).wood;
	let sold = 0;
	let refused = 0;
	for (let i = 0; i < 200 && refused < 2; i++) {
		const out = await op(p, { action: 'sellResource', resource: 'wood', qty: 5000 }, T0 + 1000);
		if (out.ok) sold += 5000;
		else refused++;
	}
	assert.ok(sold <= (1000 + wood * 1) * TRADE_SLACK + TRADE_SLACK_UNITS + 1e-6, `${sold} units sold of a stock of 1000`);
	assert.ok(refused >= 2, 'it ends');
});

const HOARD = 100_000_000;
const hoard = (): PersistedGame => {
	const base = game();
	// a big purse and stock, so the loose slack of the trade bound (twice the estimate plus a floor) is small beside the trades below
	return { ...base, resources: { ...base.resources, wood: HOARD, gold: HOARD } } as PersistedGame;
};

test('a save that still holds the pre-sale stock does not clear the sale: the same stock cannot be sold again', async () => {
	const p = await player(hoard());
	assert.equal((await op(p, { action: 'sellResource', resource: 'wood', qty: 99_000_000 }, T0 + 1000)).ok, true);
	// another browser uploads its older picture: 100,000,000 wood and the old gold
	const rev = p.m.rows.get(p.id)!.rev;
	const saved = await save(p.m, p.id, hoard(), rev, T0 + 2 * MIN);
	assert.equal(saved.kind, 'ok', JSON.stringify(saved));
	const kept = p.m.ledgers.get(p.id)!.stats.tradeSince.sold.wood;
	assert.ok(kept > 90_000_000 && kept <= 99_000_000, `most of the sale stays on the record, got ${kept}`);
	// the record counts against the bound (twice the stock plus a floor, a week of income at most): a sale on top of it that the bound cannot hold is refused
	assert.equal((await op(p, { action: 'sellResource', resource: 'wood', qty: 150_000_000 }, T0 + 3 * MIN)).ok, false);
});

test('a purchase stays on the record until the gold it cost is gone from the saved purse', async () => {
	const p = await player(hoard());
	assert.equal((await op(p, { action: 'buyResource', resource: 'wood', qty: 80_000_000 }, T0 + 1000)).ok, true);
	const boughtGold = p.m.ledgers.get(p.id)!.stats.tradeSince.boughtGold;
	assert.ok(boughtGold > 100_000_000);
	// a modified browser uploads the wood but not the debit
	const rev = p.m.rows.get(p.id)!.rev;
	const base = hoard();
	const saved = await save(p.m, p.id, { ...base, resources: { ...base.resources, wood: 180_000_000 } } as PersistedGame, rev, T0 + 2 * MIN);
	assert.equal(saved.kind, 'ok', JSON.stringify(saved));
	const kept = p.m.ledgers.get(p.id)!.stats.tradeSince.boughtGold;
	assert.ok(kept > boughtGold * 0.8 && kept <= boughtGold, `most of the debit stays on the record, got ${kept} of ${boughtGold}`);
});

test('a new gold peak is written at once, not at the next ten-minute count', async () => {
	const p = await player(stocked());
	const before = p.m.ledgers.get(p.id)!.stats.goldPeak;
	const rev = p.m.rows.get(p.id)!.rev;
	const richer = stocked();
	const saved = await save(p.m, p.id, { ...richer, resources: { ...richer.resources, gold: 700 } } as PersistedGame, rev, T0 + 2 * MIN);
	assert.equal(saved.kind, 'ok', JSON.stringify(saved));
	assert.equal(p.m.ledgers.get(p.id)!.stats.goldPeak, 700);
	assert.ok(before < 700);
});

test('gold from a flagged save is not counted towards the peak', async () => {
	const p = await player(stocked());
	const rev = p.m.rows.get(p.id)!.rev;
	const forged = stocked();
	const saved = await save(p.m, p.id, { ...forged, resources: { ...forged.resources, gold: 90_000_000_000 } } as PersistedGame, rev, T0 + 2 * MIN);
	assert.equal(saved.kind, 'ok');
	if (saved.kind === 'ok') assert.ok(saved.flags.length > 0, 'the save is flagged');
	assert.ok(p.m.ledgers.get(p.id)!.stats.goldPeak < 90_000_000_000);
});

test('a retained deduction is released by the next correct save, it does not stay for ever (review)', async () => {
	const p = await player(hoard());
	assert.equal((await op(p, { action: 'sellResource', resource: 'wood', qty: 90_000_000 }, T0 + 1000)).ok, true);
	// another browser's picture first (it still holds the old stock) ...
	let rev = p.m.rows.get(p.id)!.rev;
	assert.equal((await save(p.m, p.id, hoard(), rev, T0 + 2 * MIN)).kind, 'ok');
	assert.ok(p.m.ledgers.get(p.id)!.stats.tradeSince.sold.wood > 0);
	// ... then the corrected one, with the stock the sale left
	rev = p.m.rows.get(p.id)!.rev;
	const base = hoard();
	assert.equal(
		(await save(p.m, p.id, { ...base, resources: { ...base.resources, wood: 10_000_000, gold: HOARD } } as PersistedGame, rev, T0 + 4 * MIN)).kind,
		'ok',
	);
	assert.deepEqual(p.m.ledgers.get(p.id)!.stats.tradeSince.sold, {}, 'released');
	assert.equal(
		(await op(p, { action: 'sellResource', resource: 'wood', qty: 8_000_000 }, T0 + 5 * MIN)).ok,
		true,
		'and the player can sell what they really hold',
	);
});

test('a purchase the browser lost never shows as a debit: the record is dropped after its age, and the player can buy again (jx7)', async () => {
	const p = await player(hoard());
	assert.equal((await op(p, { action: 'buyResource', resource: 'wood', qty: 80_000_000 }, T0 + 1000)).ok, true);
	// the browser lost the purchase (a reload): every save still holds the full purse, so nothing releases the record
	let rev = p.m.rows.get(p.id)!.rev;
	assert.equal((await save(p.m, p.id, hoard(), rev, T0 + 2 * MIN)).kind, 'ok');
	assert.ok(p.m.ledgers.get(p.id)!.stats.tradeSince.boughtGold > 0, 'still held inside its age');
	assert.equal((await op(p, { action: 'buyResource', resource: 'wood', qty: 80_000_000 }, T0 + 3 * MIN)).ok, false, 'refused while the record holds');
	rev = p.m.rows.get(p.id)!.rev;
	assert.equal((await save(p.m, p.id, hoard(), rev, T0 + 40 * MIN)).kind, 'ok');
	assert.equal(p.m.ledgers.get(p.id)!.stats.tradeSince.boughtGold, 0, 'dropped once it is older than the limit');
	assert.equal((await op(p, { action: 'buyResource', resource: 'wood', qty: 80_000_000 }, T0 + 41 * MIN)).ok, true);
});

test('a trade after the old record expired starts a fresh one, with its own age and only its own units (review)', async () => {
	const { sellResource } = await import('../../src/lib/offline/trade');
	const { emptyStats } = await import('../../src/lib/offline/stats');
	const { zeroTotals } = await import('../../src/lib/offline/ledger');
	// 1000 wood saved at second 0 and no income; 800 were sold at second 1 and no save has released them since
	const stored = { core: { resources: { wood: 1000 } }, summary: { rates: {} }, serverSavedAt: 0 } as unknown as StoredSave;
	const ledger = {
		granted: zeroTotals(),
		grantedSeen: zeroTotals(),
		stats: { ...emptyStats(), tradeSince: { sold: { wood: 800 }, boughtGold: 0, since: 1 } },
	} as never;
	// inside the record's age the 800 still count (the 300 more fit the bound, 2 x 1000 + the floor, only because the slack is loose)
	const inside = sellResource(ledger, stored, 100, 'wood', 300);
	assert.equal(inside.ok && inside.ledger.stats.tradeSince.sold.wood, 1100);
	// past the age the old record is dropped first: the new trade carries its own units and age
	const later = TRADE_RECORD_MAX_AGE_SEC + 2;
	const out = sellResource(ledger, stored, later, 'wood', 300);
	assert.equal(out.ok, true);
	if (out.ok) {
		assert.deepEqual(out.ledger.stats.tradeSince.sold, { wood: 300 }, 'the expired 800 are gone from the record');
		assert.equal(out.ledger.stats.tradeSince.since, later, 'a fresh age, not the old one');
	}
});

test('a save that was on its way when the merchant paid does not make the server forget that gold: the player can spend what they were paid', async () => {
	const p = await player(hoard());
	const sold = await op(p, { action: 'sellResource', resource: 'wood', qty: 99_000 }, T0 + 1000);
	assert.equal(sold.ok, true);
	// the browser's save was taken before the sale and is accepted after it: it holds the old purse
	const rev = p.m.rows.get(p.id)!.rev;
	assert.equal((await save(p.m, p.id, hoard(), rev, T0 + 2 * MIN)).kind, 'ok');
	// the player really holds 100,000 + the payout now: spending most of it on wood must not be refused
	const held = 100_000 + sold.gold;
	const units = Math.floor((held * 0.9) / 1.5);
	assert.equal((await op(p, { action: 'buyResource', resource: 'wood', qty: units }, T0 + 3 * MIN)).ok, true, `buying ${units} wood with ${held} gold held`);
});

test('a flagged save keeps the land and farm facts of the save before it, so a cheat cannot unlock a deed', async () => {
	const p = await player(stocked());
	const before = p.m.rows.get(p.id)!.summary.derived.deedWorld;
	const rev = p.m.rows.get(p.id)!.rev;
	const forged = stocked();
	const saved = await save(
		p.m,
		p.id,
		{ ...forged, farmLevels: { chicken: 5000 }, resources: { ...forged.resources, gold: 90_000_000_000 } } as PersistedGame,
		rev,
		T0 + 2 * MIN,
	);
	assert.equal(saved.kind, 'ok');
	if (saved.kind === 'ok') assert.ok(saved.flags.length > 0);
	assert.deepEqual(p.m.rows.get(p.id)!.summary.derived.deedWorld, before);
});

// IDL-121: the merchant's shelf is rolled, refreshed and priced by the server

const shelfOf = (p: Awaited<ReturnType<typeof player>>) => p.m.ledgers.get(p.id)!.stats.shelf!;
const spentOf = (p: Awaited<ReturnType<typeof player>>) => p.m.ledgers.get(p.id)!.stats.tradeSince.boughtGold;

test('the shelf is rolled by the server on the first ask, only looked at while it is not due, and rolled again when its time is up', async () => {
	const p = await player();
	const first = await op(p, { action: 'shelf', mode: 'rotate' });
	assert.equal(first.ok, true);
	assert.equal(shelfOf(p).offers.length, MERCHANT_GOODS.offers);
	assert.equal(first.shelf!.offers.length, MERCHANT_GOODS.offers);
	const offers = shelfOf(p).offers;
	await op(p, { action: 'shelf', mode: 'rotate' }, T0 + 2 * MIN);
	assert.deepEqual(shelfOf(p).offers, offers, 'not due: the same shelf');
	assert.equal(shelfOf(p).rolls, 1);
	await stay(p, 40);
	await op(p, { action: 'shelf', mode: 'rotate' }, T0 + 41 * MIN);
	assert.equal(shelfOf(p).rolls, 2, 'due: rolled again');
	assert.notDeepEqual(shelfOf(p).offers, offers);
});

test('a piece is bought by its place on the server shelf at the server price; a piece it never held, or a gone one, is refused', async () => {
	const p = await player();
	await op(p, { action: 'shelf', mode: 'rotate' });
	const [first, second] = shelfOf(p).offers;
	const bought = await op(p, { action: 'buyOffer', index: 1, item: second });
	assert.equal(bought.ok, true);
	assert.deepEqual(shelfOf(p).offers.length, MERCHANT_GOODS.offers - 1);
	assert.ok(!shelfOf(p).offers.some((o) => JSON.stringify(o) === JSON.stringify(second)), 'the piece left the shelf');
	assert.equal(spentOf(p), shopPriceOf(second), 'the price is recorded as spent, worked out by the server');
	assert.equal((await op(p, { action: 'buyOffer', index: 1, item: second })).ok, false, 'a piece cannot be bought twice');
	const forged = { ...first, quality: 999, rarity: 'legendary' as const };
	assert.equal((await op(p, { action: 'buyOffer', index: 0, item: forged })).ok, false, 'a forged piece is not on the shelf');
	assert.equal((await op(p, { action: 'buyOffer', item: forged })).ok, false);
	assert.equal(spentOf(p), shopPriceOf(second), 'a refused purchase records nothing');
	assert.equal((await op(p, { action: 'buyOffer', item: first })).ok, true, 'an older browser names only the piece');
});

test('a refresh: three free ones, a cooldown between any two, then the doubling price, recorded as spent and refused beyond what the player can plausibly pay', async () => {
	const p = await player();
	await op(p, { action: 'shelf', mode: 'rotate' });
	const at = (n: number) => T0 + MIN * (1 + n);
	for (let i = 0; i < MERCHANT_GOODS.refresh.freePerWindow; i++) {
		assert.equal((await op(p, { action: 'shelf', mode: 'refresh' }, at(i + 1))).ok, true, `free ${i}`);
	}
	assert.equal(spentOf(p), 0, 'the free ones cost nothing');
	assert.equal((await op(p, { action: 'shelf', mode: 'refresh' }, at(3) + 1000)).ok, false, 'the cooldown');
	let total = 0;
	let n = 4;
	for (let paid = 0; paid < 3; paid++, n++) {
		const reply = await op(p, { action: 'shelf', mode: 'refresh' }, at(n));
		assert.equal(reply.ok, true, `paid ${paid}`);
		assert.equal(reply.shelf!.charged, refreshCost(paid));
		total += refreshCost(paid);
		assert.equal(spentOf(p), total);
	}
	assert.equal(shelfOf(p).paid, 3);
	assert.equal((await op(p, { action: 'shelf', mode: 'refresh' }, at(n))).ok, false, 'a price far beyond the gold the player could have');
	assert.equal(spentOf(p), total, 'nothing recorded for the refusal');
});

test('a shop potion is priced by the server and recorded as spent', async () => {
	const p = await player();
	assert.equal((await op(p, { action: 'buyShop', id: 'potion_minor', qty: 3 })).ok, true);
	assert.ok(spentOf(p) > 0, 'the shop price is recorded');
	const before = spentOf(p);
	assert.equal((await op(p, { action: 'buyShop', id: 'steel_helm', qty: 1 })).ok, false);
	assert.equal(spentOf(p), before);
});

/** A player whose last save holds a lot of gold, so the price of an upgrade is plausible */
const richPlayer = () => {
	const state = game();
	state.resources = { ...state.resources, gold: 1e12 };
	return player(state);
};

test('a merchant upgrade level is priced by the server from the level it knows, recorded as spent, and compounds; an unknown, retired or maxed one is refused', async () => {
	const p = await richPlayer();
	const first = await op(p, { action: 'upgrade', id: 'haggler' });
	assert.equal(first.ok, true);
	assert.equal(first.upgrade!.level, 1);
	assert.equal(first.upgrade!.cost, merchantUpgradeCost('haggler', 0));
	assert.equal(spentOf(p), first.upgrade!.cost);
	const second = await op(p, { action: 'upgrade', id: 'haggler' });
	assert.equal(second.upgrade!.level, 2, 'the next level is priced from the one the server holds, not from a save');
	assert.equal(second.upgrade!.cost, merchantUpgradeCost('haggler', 1));
	assert.equal(p.m.ledgers.get(p.id)!.stats.tradeSince.upgrades!.haggler, 2);
	for (const id of ['nonsense', 'packrat', '__proto__']) assert.equal((await op(p, { action: 'upgrade', id })).ok, false, id);
});

test('Pack Rat grows the server bag at once', async () => {
	const p = await richPlayer();
	const before = p.inv().bag.length;
	const bought = await op(p, { action: 'upgrade', id: 'packrat2' });
	assert.equal(bought.ok, true);
	assert.equal(bought.inv.bag.length, before + MERCHANT_UPGRADES.packrat2.effectPerLevel);
});

test('an upgrade the player could not have paid for is refused and records nothing', async () => {
	const p = await player(); // 100 gold in the last save
	assert.equal((await op(p, { action: 'upgrade', id: 'packrat2' })).ok, false);
	assert.equal(spentOf(p), 0);
});

// ---------------------------------------------------------------------------------------------------- gear never comes from an upload

/** The same game with gear nobody gave the player: worn, in the bag, and an auto-sell filter. */
const forge = (state: PersistedGame, playSeconds: number): PersistedGame => ({
	...state,
	playSeconds,
	equipment: { ...state.equipment, head: plainItem('obsidian_helm'), mainHand: plainItem('obsidian_blade') },
	bag: addDrop(state.bag, { kind: 'gear', item: plainItem('obsidian_cuirass') }).bag,
});
const carries = (inv: Inventory) => JSON.stringify([inv.equipment, inv.bag]);
const noForgery = (m: ReturnType<typeof memory>, id: string) => {
	assert.doesNotMatch(carries(m.ledgers.get(id)!.inv!), /obsidian/, "the ledger's inventory");
	assert.doesNotMatch(JSON.stringify([m.rows.get(id)!.core.equipment, m.rows.get(id)!.core.bag]), /obsidian/, 'the stored save');
};

test('a first save seeds the starter kit, whatever gear it carries', async () => {
	const p = await player(forge(game(), 1000));
	noForgery(p.m, p.id);
	assert.equal(p.inv().equipment.mainHand?.base, 'wooden_sword');
});

test('an upload with the play time put back restores no gear: the ledger keeps its own', async () => {
	const state = game();
	const p = await player(state);
	const head = plainItem('steel_helm');
	p.m.ledgers.set(p.id, { ...p.m.ledgers.get(p.id)!, inv: { ...p.inv(), equipment: { ...p.inv().equipment, head }, ver: 5 } });
	const out = await save(p.m, p.id, forge(state, state.playSeconds - 10), 1, T0 + 2 * MIN);
	assert.equal(out.kind, 'ok', JSON.stringify(out));
	noForgery(p.m, p.id);
	assert.equal(p.inv().equipment.head?.base, 'steel_helm');
});

test('an upload that looks like a New Game gets the starter kit, never its own gear', async () => {
	const state = game();
	const p = await player(state);
	const out = await save(p.m, p.id, forge(state, 5), 1, T0 + 2 * MIN);
	assert.equal(out.kind, 'ok', JSON.stringify(out));
	noForgery(p.m, p.id);
	assert.equal(p.inv().equipment.mainHand?.base, 'wooden_sword');
	assert.ok(p.inv().ver > 1, 'a newer inventory, so the browser takes it');
});

test('the first save after the server removed the game seeds the starter kit', async () => {
	const state = game();
	const p = await player(state);
	await startNewGame({ ledgers: p.m.ledgerRepo, saves: p.m.saves }, p.id, T0 + MIN);
	const out = await save(p.m, p.id, forge(state, state.playSeconds), 0, T0 + 2 * MIN);
	assert.equal(out.kind, 'ok', JSON.stringify(out));
	noForgery(p.m, p.id);
});

test('a first save while the ledger cannot be read stores the starter kit, so the ledger made later holds it too', async () => {
	const m = memory();
	const broken = { load: async () => Promise.reject(new Error('down')), commit: m.ledgerRepo.commit };
	const out = await acceptSave(m.saves, 'u1', 'Zoë', encodeSave(forge(game(), 1000)), 0, T0, false, broken);
	assert.equal(out.kind, 'ok', JSON.stringify(out));
	ok(await syncTickets(m.deps, 'u1', T0 + MIN));
	noForgery(m, 'u1');
});

test('a ledger without an inventory takes the one of the stored save, not of the upload', async () => {
	const state = game();
	const p = await player(state);
	p.m.ledgers.set(p.id, { ...p.m.ledgers.get(p.id)!, inv: null });
	const out = await save(p.m, p.id, forge(state, state.playSeconds + 120), 1, T0 + 2 * MIN);
	assert.equal(out.kind, 'ok', JSON.stringify(out));
	noForgery(p.m, p.id);
});
