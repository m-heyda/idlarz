import test from 'node:test';
import assert from 'node:assert/strict';
import { COMBAT } from '../../src/config/combatConfig';
import { STARTER_EQUIPMENT } from '../../src/config/itemCatalog';
import { SKILL_EFFECT_SEC } from '../../src/catalog/skillEffects';
import { SKILL_LEVEL_XP, SKILL_ROSTER, skillAtLevel, type RosterSkillId } from '../../src/catalog/skillRoster';
import { simSetup, spentCharacter, type SimSetup } from '../../src/lib/fightSim';
import { runCombat } from '../../src/lib/offline/fight';
import type { Ledger } from '../../src/lib/offline/ledger';
import { CAST_EVENT_KINDS } from '../../src/lib/offline/fightTypes';
import { readCombat } from '../../src/lib/offline/ledgerRead';
import { emptySkillbook } from '../../src/lib/offline/skillbook';

// IDL-417: the effects of the Skills v2 skills in the server fight engine, one test each. Every effect is judged against a control run with the same seed and no cast: a cast that draws no random number leaves the swings of both sides alone,
// so what differs is what the skill did.

(COMBAT.auto as { minWinChance: number }).minWinChance = 0;

const setup = (over: Partial<SimSetup> = {}) =>
	simSetup({
		equipment: STARTER_EQUIPMENT,
		character: spentCharacter({ intelligence: 80 }),
		level: 50,
		monsters: [{ type: 'thistleBoar', level: 10 }],
		seed: 'skill-fx',
		...over,
	});

const UNLOCKED: RosterSkillId[] = ['flame_hand', 'poison', 'evil_eye', 'comet', 'starburst'];

/** A fight opened and the skills made usable: the shared ones unlocked, mana full. */
const opened = (over: Partial<SimSetup> = {}, level = 1) => {
	const s = setup(over);
	const started = runCombat(s.ledger, s.env(s.start), { autoUse: false }).ledger;
	assert.ok(started.combat!.fight, 'a fight is open');
	const xp: Record<string, number> = {};
	if (level > 1) for (const id of [...UNLOCKED, 'whirlwind', 'jade_spire', 'chain_orbs', 'void_meteor']) xp[id] = [0, 0, 2000, 5000, 9500][level] ?? 0;
	const book = { ...emptySkillbook(), unlocked: UNLOCKED, xp };
	const ledger: Ledger = { ...started, stats: { ...started.stats, skillbook: book }, combat: { ...started.combat!, mp: s.ledger.combat!.mp + 1000 } };
	return { s, ledger };
};

/** A hand cast: the skill has to be in a slot of the loadout, so it is put in slot 1 first (the engine refuses a skill that is not slotted). */
const cast = (s: ReturnType<typeof setup>, ledger: Ledger, id: RosterSkillId, at = 1) =>
	runCombat({ ...ledger, stats: { ...ledger.stats, skillbook: { ...ledger.stats.skillbook, loadout: [id, null, null] } } }, s.env(s.start + at), {
		commands: [{ kind: 'skill', id }],
		autoUse: false,
	}).ledger;
const advance = (s: ReturnType<typeof setup>, ledger: Ledger, to: number) => runCombat(ledger, s.env(s.start + to), { autoUse: false }).ledger;
const fightOf = (ledger: Ledger) => ledger.combat!.fight!;
const xpOf = (ledger: Ledger, id: string): number => ledger.stats.skillbook.xp[id] ?? 0;
const near = (actual: number, expected: number, tolerance: number, label: string) =>
	assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} is not within ${tolerance} of ${expected}`);

test('Flame Hand and Poison: damage over time worth power x hit a second, for their own length, ignoring armor', () => {
	for (const [id, sec] of [
		['flame_hand', SKILL_EFFECT_SEC.burnSec],
		['poison', SKILL_EFFECT_SEC.poisonSec],
	] as const) {
		const { s, ledger } = opened({ playerClass: 'warrior' });
		const control = advance(s, ledger, sec + 3);
		const lit = advance(s, cast(s, ledger, id), sec + 3);
		const perSec = fightOf(ledger).profile.hit * fightOf(ledger).profile.attacksPerSec * skillAtLevel(id, 1).power;
		near(fightOf(control).monsterHp - fightOf(lit).monsterHp, perSec * sec, 1.5, `${id} total`);
		assert.equal(fightOf(lit).skillFx, undefined, 'the effect is gone when it has run out');
		// still burning in the middle of it
		const mid = advance(s, cast(s, ledger, id), 3);
		assert.ok((fightOf(mid).skillFx?.[id === 'flame_hand' ? 'burn' : 'poison']?.leftSec ?? 0) > 0);
	}
});

test('Evil Eye cuts what the monster does by its share for its length; a recast replaces it', () => {
	const { s, ledger } = opened({ playerClass: 'warrior' });
	const span = SKILL_EFFECT_SEC.curseSec;
	const control = fightOf(advance(s, ledger, span + 1)).hurt ?? 0;
	const cursedLedger = advance(s, cast(s, ledger, 'evil_eye'), span + 1);
	const cursed = fightOf(cursedLedger).hurt ?? 0;
	assert.ok(control > 0, 'the control run was hit');
	assert.ok(cursed < control, `${cursed} < ${control}`);
	near(cursed / control, 1 - skillAtLevel('evil_eye', 1).power, 0.12, 'share of the damage that is left');
	assert.equal(fightOf(cursedLedger).skillFx?.curse, undefined);
});

test('Evil Eye is resisted by a boss now and then (mana and cooldown spent, no XP) and lands on one that has no resist', () => {
	let landed = 0;
	let resisted = 0;
	for (let n = 0; n < 40; n++) {
		const { s, ledger } = opened({ monsters: [{ type: 'bossGreatAuroch', level: 15 }], seed: `eye-${n}` });
		const out = cast(s, ledger, 'evil_eye');
		const log = out.combat!.log;
		const cursed = !!fightOf(out).skillFx?.curse;
		assert.equal(cursed, !log.some((e) => e.kind === 'resist'));
		assert.equal(xpOf(out, 'evil_eye'), cursed ? skillAtLevel('evil_eye', 1).cooldownSec : 0);
		assert.ok(out.combat!.mp < ledger.combat!.mp && (out.combat!.cd.evil_eye ?? 0) > 0, 'mana and cooldown are spent either way');
		if (cursed) landed++;
		else resisted++;
	}
	assert.ok(landed > 0 && resisted > 0, `${landed} landed, ${resisted} resisted`);
	const { s, ledger } = opened();
	assert.ok(fightOf(cast(s, ledger, 'evil_eye')).skillFx?.curse, 'a monster without resist is always cursed');
});

test('Jade Spire (Paladin) absorbs damage up to its share of max HP before the hero is hurt, and runs out with time', () => {
	const { s, ledger } = opened({ playerClass: 'paladin' });
	const ward = skillAtLevel('jade_spire', 1).power * fightOf(ledger).profile.maxHp;
	const span = 8;
	const control = fightOf(advance(s, ledger, span)).hurt ?? 0;
	const warded = fightOf(advance(s, cast(s, ledger, 'jade_spire'), span)).hurt ?? 0;
	near(control - warded, Math.min(ward, control), 1, 'what the ward took');
	const spent = advance(s, cast(s, ledger, 'jade_spire'), SKILL_EFFECT_SEC.wardSec + 1);
	assert.equal(fightOf(spent).skillFx?.ward, undefined, 'a ward does not outlast its time');
});

test('Comet is one hit of power x hit with the armor applied, no crit, and it is a cast that did something', () => {
	const { s, ledger } = opened();
	const out = cast(s, ledger, 'comet');
	const event = out.combat!.log.find((e) => e.kind === 'skill' && e.id === 'comet');
	assert.ok(event?.amount);
	const raw = fightOf(ledger).profile.hit * skillAtLevel('comet', 1).power;
	assert.ok(event!.amount! <= raw + 0.1 && event!.amount! > raw * 0.3, `${event!.amount} of ${raw}`);
	near(fightOf(ledger).monsterHp - fightOf(out).monsterHp, event!.amount!, 8, 'the monster lost what the event says (plus a swing)');
	assert.equal(xpOf(out, 'comet'), skillAtLevel('comet', 1).cooldownSec);
});

test('Void Meteor (Mage) lands after its delay, not before, and only once', () => {
	const { s, ledger } = opened({ playerClass: 'mage' });
	const out = cast(s, ledger, 'void_meteor');
	assert.ok(fightOf(out).skillFx?.meteor, 'the meteor is on its way');
	assert.equal(
		out.combat!.log.filter((e) => e.kind === 'skill' && e.amount !== undefined).length,
		0,
		'nothing has landed yet (the cast itself is an event without damage)',
	);
	const after = advance(s, out, 1 + SKILL_EFFECT_SEC.delayedHitSec + 1);
	const hits = after.combat!.log.filter((e) => e.kind === 'skill' && e.id === 'void_meteor' && e.amount !== undefined);
	assert.equal(hits.length, 1);
	assert.equal(fightOf(after).skillFx, undefined);
	const raw = fightOf(ledger).profile.hit * skillAtLevel('void_meteor', 1).power;
	assert.ok(hits[0].amount! > raw * 0.3 && hits[0].amount! <= raw + 0.1);
});

test('Chain Orbs (Ranger) strikes twice, the second for its share of a hit', () => {
	const { s, ledger } = opened({ playerClass: 'ranger' });
	const control = runCombat(ledger, s.env(s.start + 1), { autoUse: false }).ledger;
	const out = cast(s, ledger, 'chain_orbs');
	const swings = (l: Ledger) => l.combat!.log.filter((e) => e.kind === 'hit' || e.kind === 'crit' || e.kind === 'super');
	assert.equal(swings(out).length, swings(control).length + 2, 'two strikes more than the control');
	assert.ok(out.combat!.log.some((e) => e.kind === 'skill' && e.id === 'chain_orbs'));
	assert.ok(fightOf(out).monsterHp < fightOf(control).monsterHp);
});

test('Whirlwind (Warrior) speeds the swings up for its length and Starburst raises the crit chance', () => {
	const { s, ledger } = opened({ playerClass: 'warrior' });
	const span = SKILL_EFFECT_SEC.hasteSec;
	const control = fightOf(ledger).monsterHp - fightOf(advance(s, ledger, span + 1)).monsterHp;
	const hasty = fightOf(ledger).monsterHp - fightOf(advance(s, cast(s, ledger, 'whirlwind'), span + 1)).monsterHp;
	assert.ok(hasty > control * 1.25, `${hasty} vs ${control}`);
	assert.equal(fightOf(advance(s, cast(s, ledger, 'whirlwind'), span + 2)).skillFx, undefined);

	let plain = 0;
	let focused = 0;
	for (let n = 0; n < 24; n++) {
		const run = opened({ seed: `star-${n}` });
		const start = fightOf(run.ledger).monsterHp;
		const left = (l: Ledger) => l.combat!.fight?.monsterHp ?? 0;
		plain += start - left(advance(run.s, run.ledger, 10));
		focused += start - left(advance(run.s, cast(run.s, run.ledger, 'starburst'), 10));
	}
	assert.ok(focused > plain * 1.05, `${focused} vs ${plain}`);
});

test('a skill that is locked, of another class, under its level, on cooldown or too dear is refused and costs nothing', () => {
	const { s, ledger } = opened({ playerClass: 'warrior' });
	const refused = (l: Ledger, id: RosterSkillId) => {
		const out = cast(s, l, id);
		assert.equal(out.combat!.cd[id] ?? 0, 0, `${id} has no cooldown`);
		assert.equal(xpOf(out, id), 0);
		assert.equal(fightOf(out).skillFx, undefined);
	};
	refused({ ...ledger, stats: { ...ledger.stats, skillbook: emptySkillbook() } }, 'flame_hand');
	refused(ledger, 'jade_spire');
	refused(ledger, 'void_meteor');
	const young = opened({ playerClass: 'warrior', level: 10 });
	assert.equal(young.ledger.combat!.fight!.profile.level, 10);
	assert.equal(cast(young.s, young.ledger, 'comet').combat!.cd.comet ?? 0, 0, 'Comet needs level 40');
	const broke = { ...ledger, combat: { ...ledger.combat!, mp: 0 } };
	assert.equal(cast(s, broke, 'whirlwind', 0).combat!.cd.whirlwind ?? 0, 0, 'no mana');
	const once = cast(s, ledger, 'whirlwind');
	assert.ok((once.combat!.cd.whirlwind ?? 0) > 0);
	assert.equal(xpOf(once, 'whirlwind'), skillAtLevel('whirlwind', 1).cooldownSec);
	const twice = cast(s, once, 'whirlwind', 2);
	assert.equal(xpOf(twice, 'whirlwind'), xpOf(once, 'whirlwind'), 'on cooldown: no second cast');
	const cooled = advance(s, once, 1 + skillAtLevel('whirlwind', 1).cooldownSec + 1);
	assert.equal(cooled.combat!.cd.whirlwind, 0, 'the cooldown runs down');
});

test('a higher skill level makes the effect stronger and the cooldown shorter', () => {
	const low = opened({ playerClass: 'warrior' });
	const high = opened({ playerClass: 'warrior' }, 4);
	const power = (r: typeof low, id: RosterSkillId) => fightOf(cast(r.s, r.ledger, id)).skillFx;
	assert.ok(power(high, 'flame_hand')!.burn!.perSec > power(low, 'flame_hand')!.burn!.perSec);
	assert.ok((cast(high.s, high.ledger, 'whirlwind').combat!.cd.whirlwind ?? 0) < (cast(low.s, low.ledger, 'whirlwind').combat!.cd.whirlwind ?? 0));
});

test('Heal and Stun are untouched: the cooldowns keep their three keys and a Heal still reads its old numbers', () => {
	const { s, ledger } = opened();
	assert.deepEqual(Object.keys(ledger.combat!.cd).sort(), ['heal', 'potion', 'stun']);
	const hurt = { ...ledger, combat: { ...ledger.combat!, hp: 30 } };
	const healed = runCombat(hurt, s.env(s.start + 1), { commands: [{ kind: 'skill', id: 'heal' }], autoUse: false }).ledger;
	assert.ok(healed.combat!.log.some((e) => e.kind === 'heal'));
	assert.ok(SKILL_ROSTER.heal.base.cooldownSec > 0);
});

test('a stored fight keeps its skill effects through the ledger reader, and a damaged record is dropped, not the fight', () => {
	const { s, ledger } = opened({ playerClass: 'warrior' });
	const lit = cast(s, ledger, 'flame_hand');
	const round = readCombat(JSON.parse(JSON.stringify(lit.combat)));
	assert.deepEqual(round!.fight!.skillFx, fightOf(lit).skillFx);
	const damaged = readCombat({
		...JSON.parse(JSON.stringify(lit.combat)),
		fight: { ...JSON.parse(JSON.stringify(fightOf(lit))), skillFx: { burn: { leftSec: 'x', perSec: 3 } } },
	});
	assert.ok(damaged!.fight, 'the fight is still open');
	assert.equal(damaged!.fight!.skillFx, undefined);
	const unknown = readCombat({
		...JSON.parse(JSON.stringify(lit.combat)),
		fight: { ...JSON.parse(JSON.stringify(fightOf(lit))), skillFx: { frost: { leftSec: 1 } } },
	});
	assert.equal(unknown!.fight!.skillFx, undefined);
	// the effect keeps working across requests: the burn of the stored fight goes on
	const resumed = advance(s, { ...lit, combat: round! }, 6);
	assert.ok(fightOf(resumed).monsterHp < fightOf(lit).monsterHp);
});

test('every skill a hero casts by hand leaves an event the answer counts as accepted, so the hotbar never says "not ready" for a cast that went through', () => {
	const cases: [RosterSkillId, NonNullable<SimSetup['playerClass']>][] = [
		['flame_hand', 'warrior'],
		['poison', 'warrior'],
		['evil_eye', 'warrior'],
		['comet', 'warrior'],
		['starburst', 'warrior'],
		['whirlwind', 'warrior'],
		['jade_spire', 'paladin'],
		['chain_orbs', 'ranger'],
		['void_meteor', 'mage'],
	];
	for (const [id, playerClass] of cases) {
		const { s, ledger } = opened({ playerClass });
		const before = ledger.combat!.eventNo;
		const out = cast(s, ledger, id);
		assert.ok((out.combat!.cd[id] ?? 0) > 0, `${id} was cast`);
		assert.ok(
			out.combat!.log.some((e) => e.no > before && CAST_EVENT_KINDS.has(e.kind)),
			`${id} left no event for the answer to count`,
		);
	}
});

test('Heal and Stun are cast at their level (IDL-425): level 1 is the old numbers, a higher level heals more, freezes longer, costs more mana and cools down sooner', () => {
	const at = (xp: number) => {
		const { s, ledger } = opened({ playerClass: 'warrior' });
		const book = { ...ledger.stats.skillbook, xp: { heal: xp, stun: xp }, loadout: ['heal', 'stun', null] };
		const hurt: Ledger = { ...ledger, stats: { ...ledger.stats, skillbook: book }, combat: { ...ledger.combat!, hp: 1, mp: 100 } };
		const healed = runCombat(hurt, s.env(s.start + 1), { commands: [{ kind: 'skill', id: 'heal' }], autoUse: false }).ledger;
		const stunned = runCombat(hurt, s.env(s.start + 1), { commands: [{ kind: 'skill', id: 'stun' }], autoUse: false }).ledger;
		return {
			heal: healed.combat!.log.find((e) => e.kind === 'heal')!.amount!,
			healMana: 100 - healed.combat!.mp,
			healCd: healed.combat!.cd.heal,
			stun: stunned.combat!.log.find((e) => e.kind === 'stun')!.amount!,
			stunCd: stunned.combat!.cd.stun,
		};
	};
	const one = at(0);
	assert.deepEqual([one.healCd, one.stun, one.stunCd], [12, 10, 30], 'level 1: the numbers of SKILLS');
	const ten = at(SKILL_LEVEL_XP[9]);
	assert.ok(ten.heal > one.heal, `${ten.heal} vs ${one.heal}`);
	assert.ok(ten.healMana > one.healMana && ten.healCd < 12 && ten.stun > 10 && ten.stunCd < 30);
});
