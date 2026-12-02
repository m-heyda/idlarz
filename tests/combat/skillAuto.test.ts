import test from 'node:test';
import assert from 'node:assert/strict';
import { COMBAT } from '../../src/config/combatConfig';
import { STARTER_EQUIPMENT } from '../../src/config/itemCatalog';
import { type RosterSkillId } from '../../src/catalog/skillRoster';
import { simSetup, spentCharacter, type SimSetup } from '../../src/lib/fightSim';
import { runCombat } from '../../src/lib/offline/fight';
import { projectFight } from '../../src/lib/offline/fightProject';
import type { Ledger } from '../../src/lib/offline/ledger';
import { emptySkillbook, type Skillbook } from '../../src/lib/offline/skillbook';

// IDL-419: Auto-use follows the loadout, slot by slot. Each slot has its own Auto, each skill its own built-in trigger, and when mana is short the earlier slot wins.

(COMBAT.auto as { minWinChance: number }).minWinChance = 0;

const setup = (over: Partial<SimSetup> = {}) =>
	simSetup({ equipment: STARTER_EQUIPMENT, level: 50, monsters: [{ type: 'thistleBoar', level: 10 }], seed: 'skill-auto', playerClass: 'warrior', ...over });

/** A fight open, the loadout and Auto per slot set, and `mana` in the pool (the starter character's pool is 40) */
const opened = (book: Partial<Skillbook>, over: Partial<SimSetup> = {}, hpFraction = 1) => {
	const s = setup(over);
	const started = runCombat(s.ledger, s.env(s.start), { autoUse: false }).ledger;
	assert.ok(started.combat!.fight);
	const maxHp = started.combat!.fight!.profile.maxHp;
	const ledger: Ledger = {
		...started,
		stats: { ...started.stats, skillbook: { ...emptySkillbook(), unlocked: ['flame_hand', 'poison', 'comet'], ...book } },
		combat: { ...started.combat!, hp: maxHp * hpFraction, autoUse: true },
	};
	return { s, ledger };
};
const run = (s: ReturnType<typeof setup>, ledger: Ledger, sec: number, autoUse = true) =>
	runCombat({ ...ledger, combat: { ...ledger.combat!, autoUse } }, s.env(s.start + sec), { autoUse }).ledger;
const cooling = (l: Ledger, id: RosterSkillId) => (l.combat!.cd[id] ?? 0) > 0;

test('with nothing chosen Auto plays as it always did: Heal below half HP, Stun when ready', () => {
	const { s, ledger } = opened({}, {}, 0.4);
	const out = run(s, ledger, 2);
	assert.ok(cooling(out, 'heal'), 'Heal was cast below 50% HP');
	assert.ok(cooling(out, 'stun'), 'Stun was cast');
	const healthy = run(s, opened({}).ledger, 2);
	assert.ok(!cooling(healthy, 'heal'), 'no Heal at full HP');
});

test('Auto casts the skills of the loadout, not the ones outside it', () => {
	const { s, ledger } = opened({ loadout: ['whirlwind', 'flame_hand', 'comet'] }, { character: spentCharacter({ intelligence: 80 }) });
	const out = run(s, ledger, 3);
	for (const id of ['whirlwind', 'flame_hand', 'comet'] as const) assert.ok(cooling(out, id), `${id} was cast`);
	assert.ok(!cooling(out, 'heal') && !cooling(out, 'stun'), 'Heal and Stun are not slotted, so Auto leaves them');
});

test('a slot with its Auto off is left to the player; the others still cast', () => {
	const { s, ledger } = opened({ loadout: ['whirlwind', 'flame_hand', null], auto: [false, true, true] }, { character: spentCharacter({ intelligence: 80 }) });
	const out = run(s, ledger, 3);
	assert.ok(!cooling(out, 'whirlwind'));
	assert.ok(cooling(out, 'flame_hand'));
});

test('the one Auto-use switch is the master: off, no skill is cast by Auto', () => {
	const { s, ledger } = opened({ loadout: ['whirlwind', 'flame_hand', null] }, { character: spentCharacter({ intelligence: 80 }) });
	const out = run(s, ledger, 3, false);
	assert.ok(!cooling(out, 'whirlwind') && !cooling(out, 'flame_hand'));
});

test('slot order wins when the mana is short: the earlier slot gets it', () => {
	// the starter pool is 40 mana: Whirlwind costs 25 and Flame Hand 30, so only one fits
	const a = opened({ loadout: ['whirlwind', 'flame_hand', null] });
	const first = run(a.s, a.ledger, 2);
	assert.ok(cooling(first, 'whirlwind') && !cooling(first, 'flame_hand'), 'slot 1 first');
	const b = opened({ loadout: ['flame_hand', 'whirlwind', null] });
	const second = run(b.s, b.ledger, 2);
	assert.ok(cooling(second, 'flame_hand') && !cooling(second, 'whirlwind'), 'swapped: slot 1 first again');
});

test('every skill has its own trigger: the ward waits for a wounded hero, a burn is not recast while it burns', () => {
	const paladin = { playerClass: 'paladin' as const, character: spentCharacter({ intelligence: 80 }) };
	const fine = opened({ loadout: ['jade_spire', null, null] }, paladin, 1);
	assert.ok(!cooling(run(fine.s, fine.ledger, 2), 'jade_spire'), 'a healthy hero is not warded');
	const hurt = opened({ loadout: ['jade_spire', null, null] }, paladin, 0.5);
	const warded = run(hurt.s, hurt.ledger, 2);
	assert.ok(cooling(warded, 'jade_spire'), 'a wounded hero is');

	const burning = opened({ loadout: ['flame_hand', null, null] }, { character: spentCharacter({ intelligence: 80 }) });
	const lit = run(burning.s, burning.ledger, 2);
	const cdAfterFirst = lit.combat!.cd.flame_hand ?? 0;
	assert.ok(cdAfterFirst > 0 && lit.combat!.fight!.skillFx?.burn, 'lit once');
	// while it burns and cools down nothing is cast again: the cooldown only runs down
	const later = run(burning.s, lit, 6);
	assert.ok((later.combat!.cd.flame_hand ?? 0) < cdAfterFirst);
});

test('a slot the level has not opened, or a skill the hero cannot use, is never cast', () => {
	const low = opened({ loadout: ['whirlwind', 'flame_hand', 'comet'] }, { level: 8 });
	const out = run(low.s, low.ledger, 3);
	assert.ok(!cooling(out, 'flame_hand'), 'slot 2 opens at level 10');
	assert.ok(!cooling(out, 'comet'));
	const locked = opened({ loadout: ['flame_hand', null, null], unlocked: [] });
	assert.ok(!cooling(run(locked.s, locked.ledger, 3), 'flame_hand'), 'a skill not unlocked');
	const other = opened({ loadout: ['jade_spire', null, null] });
	assert.ok(!cooling(run(other.s, other.ledger, 3), 'jade_spire'), 'the Paladin skill of a Warrior');
});

test('a hand cast needs the skill in an open slot: Stun out of the loadout is refused, in it is cast, and the default loadout still has both', () => {
	const cast = (book: Partial<Skillbook>, id: RosterSkillId) => {
		const { s, ledger } = opened(book);
		return runCombat(ledger, s.env(s.start + 1), { commands: [{ kind: 'skill', id }], autoUse: false }).ledger;
	};
	assert.ok(!cooling(cast({ loadout: ['heal', null, null] }, 'stun'), 'stun'), 'Stun is not slotted');
	assert.ok(cooling(cast({ loadout: ['stun', null, null] }, 'stun'), 'stun'), 'Stun in slot 1');
	assert.ok(cooling(cast({}, 'stun'), 'stun'), 'nothing chosen: Heal and Stun as always');
});

test('the fight plan names the casts Auto makes and the cooldown each starts, so the hotbar shows a cooldown the server began between two answers', () => {
	const { s, ledger } = opened({ loadout: ['whirlwind', 'stun', 'flame_hand'] }, { character: spentCharacter({ intelligence: 80 }) });
	const c = { ...ledger.combat!, autoUse: true };
	const plan = projectFight(ledger, s.env(s.start), c);
	assert.ok(plan?.casts && plan.casts.length > 0, 'the plan has casts');
	const ids = plan!.casts!.map(([, id]) => id);
	for (const id of ['whirlwind', 'stun', 'flame_hand']) assert.ok(ids.includes(id), `${id} is in the plan`);
	const whirl = plan!.casts!.find(([, id]) => id === 'whirlwind')!;
	assert.ok(whirl[0] >= 0 && whirl[2] > 40 && whirl[2] <= 45, `the cooldown it starts: ${whirl[2]}`);
});
