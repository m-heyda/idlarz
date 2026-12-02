import test from 'node:test';
import assert from 'node:assert/strict';
import { COMBAT } from '../../src/config/combatConfig';
import { STARTER_EQUIPMENT } from '../../src/config/itemCatalog';
import { SKILL_BREAKTHROUGHS, SKILL_EXPOSE_CAP_PCT, breakNumbers } from '../../src/catalog/skillBreakthrough';
import { SKILL_EFFECT_SEC } from '../../src/catalog/skillEffects';
import { ROSTER_IDS, SKILL_LEVEL_XP, skillAtLevel, type RosterSkillId } from '../../src/catalog/skillRoster';
import { simSetup, spentCharacter, type SimSetup } from '../../src/lib/fightSim';
import { runCombat } from '../../src/lib/offline/fight';
import type { FightRecord, SkillFx } from '../../src/lib/offline/fightTypes';
import type { Ledger } from '../../src/lib/offline/ledger';
import { emptySkillbook } from '../../src/lib/offline/skillbook';

// IDL-418: the 22 behaviours of the breakthroughs in the server fight engine. Each is judged against the same skill at stage 0 (or at the stage below), same seed, so what differs is the breakthrough.

(COMBAT.auto as { minWinChance: number }).minWinChance = 0;

const LEVEL8 = SKILL_LEVEL_XP[7];
const setup = (over: Partial<SimSetup> = {}) =>
	simSetup({
		equipment: STARTER_EQUIPMENT,
		character: spentCharacter({ intelligence: 80 }),
		level: 50,
		monsters: [{ type: 'thistleBoar', level: 10 }],
		seed: 'skill-break',
		playerClass: 'warrior',
		...over,
	});

/** A fight open and the skills at level 8 with `stage` breakthroughs (the stage is only counted up to what the level allows, so level 8 holds both) */
const opened = (stage: number, over: Partial<SimSetup> = {}, patch: (fight: FightRecord) => void = () => undefined) => {
	const s = setup(over);
	const started = runCombat(s.ledger, s.env(s.start), { autoUse: false }).ledger;
	assert.ok(started.combat!.fight);
	const xp: Record<string, number> = {};
	const stages: Record<string, number> = {};
	for (const id of ROSTER_IDS) {
		xp[id] = LEVEL8;
		if (stage > 0) stages[id] = stage;
	}
	patch(started.combat!.fight!);
	const ledger: Ledger = {
		...started,
		stats: { ...started.stats, skillbook: { ...emptySkillbook(), unlocked: ['flame_hand', 'poison', 'evil_eye', 'comet', 'starburst'], xp, stage: stages } },
		combat: { ...started.combat!, mp: 1000 },
	};
	return { s, ledger };
};
type Run = ReturnType<typeof opened>;

const cast = (r: Run, ledger: Ledger, id: RosterSkillId, at = 1) =>
	runCombat({ ...ledger, stats: { ...ledger.stats, skillbook: { ...ledger.stats.skillbook, loadout: [id, null, null] } } }, r.s.env(r.s.start + at), {
		commands: [{ kind: 'skill', id }],
		autoUse: false,
	}).ledger;
const advance = (r: Run, ledger: Ledger, to: number) => runCombat(ledger, r.s.env(r.s.start + to), { autoUse: false }).ledger;
const fightOf = (ledger: Ledger) => ledger.combat!.fight!;
const fxOf = (ledger: Ledger): SkillFx => fightOf(ledger).skillFx ?? {};
const lost = (r: Run, ledger: Ledger) => fightOf(r.ledger).monsterHp - (ledger.combat!.fight?.monsterHp ?? 0);
const near = (actual: number, expected: number, tolerance: number, label: string) =>
	assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} is not within ${tolerance} of ${expected}`);

test('the table has two breakthroughs for each of the eleven skills, each with a line and a number, and stage 0 adds nothing', () => {
	assert.equal(ROSTER_IDS.length, 11);
	for (const id of ROSTER_IDS) {
		assert.equal(SKILL_BREAKTHROUGHS[id].length, 2, id);
		for (const effect of SKILL_BREAKTHROUGHS[id]) {
			assert.ok(effect.text.length > 10, `${id} has a line`);
			assert.ok(Object.keys(effect).length >= 2, `${id} has a number`);
		}
		assert.deepEqual(breakNumbers(id, 0), {});
		assert.deepEqual(Object.keys(breakNumbers(id, 1)).length > 0, true);
		assert.ok(Object.keys(breakNumbers(id, 2)).length >= Object.keys(breakNumbers(id, 1)).length, 'the second stage lays on top of the first');
	}
});

test('a stage the skill level does not allow counts for nothing', () => {
	const s = setup();
	const started = runCombat(s.ledger, s.env(s.start), { autoUse: false }).ledger;
	const ledger: Ledger = {
		...started,
		stats: { ...started.stats, skillbook: { ...emptySkillbook(), unlocked: ['flame_hand'], xp: { flame_hand: 0 }, stage: { flame_hand: 2 } } },
		combat: { ...started.combat!, mp: 1000 },
	};
	const out = cast({ s, ledger }, ledger, 'flame_hand');
	near(fxOf(out).burn!.leftSec, SKILL_EFFECT_SEC.burnSec, 0.01, 'a plain burn');
	assert.equal(fxOf(out).burn!.exposePct, undefined);
});

test('Heal: the first breakthrough adds a regeneration tail, the second turns overflow into a ward', () => {
	const hurt = (f: FightRecord) => void f;
	const base = opened(0, {}, hurt);
	const lowHp = (r: Run, hp: number): Ledger => ({ ...r.ledger, combat: { ...r.ledger.combat!, hp } });
	// two seconds into the tail (the heal lands at 1 s): 2/5 of its half-heal has arrived, well below full HP
	const plain = advance(base, cast(base, lowHp(base, 1), 'heal'), 3);
	const withTail = opened(1);
	const tail = advance(withTail, cast(withTail, lowHp(withTail, 1), 'heal'), 3);
	// the skills of these fights are at level 8: Heal restores its level's share (IDL-425)
	const heal = fightOf(base.ledger).profile.heal * (skillAtLevel('heal', 8).power / 0.25);
	near(tail.combat!.hp - plain.combat!.hp, (heal * 0.5 * 2) / 5, 0.5, 'the tail so far');
	near(fxOf(cast(withTail, lowHp(withTail, 1), 'heal')).mend!.hpPerSec, (heal * 0.5) / 5, 0.001, 'its rate');
	const warded = opened(2);
	const full = lowHp(warded, fightOf(warded.ledger).profile.maxHp - 5);
	const ward = fxOf(cast(warded, full, 'heal')).ward;
	assert.ok(ward, 'the overflow became a ward');
	near(ward!.hp, (heal - 5) * 0.5, 0.5, 'half of the overflow');
	assert.equal(fxOf(cast(withTail, lowHp(withTail, fightOf(withTail.ledger).profile.maxHp - 5), 'heal')).ward, undefined, 'not before the second breakthrough');
});

test('Stun: the stunned monster takes more damage, and is dazed after the stun', () => {
	const plain = opened(0);
	const first = opened(1);
	const hit = (r: Run) => lost(r, advance(r, cast(r, r.ledger, 'stun'), 9));
	assert.ok(hit(first) > hit(plain) * 1.1, `${hit(first)} vs ${hit(plain)}`);
	const second = opened(2);
	const stunned = cast(second, second.ledger, 'stun');
	assert.deepEqual([fxOf(stunned).slow?.waitSec, fxOf(stunned).slow?.leftSec, fxOf(stunned).slow?.pct], [skillAtLevel('stun', 8).power, 6, 30]);
	const after = advance(second, stunned, 13);
	assert.equal(fxOf(after).slow?.waitSec, 0, 'the daze has begun');
	assert.ok((fxOf(after).slow?.leftSec ?? 0) < 6 && (fxOf(after).slow?.leftSec ?? 0) > 3);
	assert.equal(fxOf(advance(second, stunned, 20)).slow, undefined, 'and it ends');
});

test('Flame Hand: a longer burn, then a burning monster takes more from your hits', () => {
	const burned = (stage: number) => {
		const r = opened(stage);
		return lost(r, advance(r, cast(r, r.ledger, 'flame_hand'), 16));
	};
	const control = (() => {
		const r = opened(0);
		return lost(r, advance(r, r.ledger, 16));
	})();
	const dot = (stage: number) => burned(stage) - control;
	const profile = fightOf(opened(0).ledger).profile;
	const perSec = profile.hit * profile.attacksPerSec * skillAtLevel('flame_hand', 8).power;
	near(dot(0), perSec * SKILL_EFFECT_SEC.burnSec, 2, 'stage 0');
	near(dot(1), perSec * (SKILL_EFFECT_SEC.burnSec + 4), 2, 'stage 1');
	assert.ok(burned(2) > burned(1), 'the exposure adds to what the hits do');
	assert.equal(fxOf(cast(opened(2), opened(2).ledger, 'flame_hand')).burn?.exposePct, 10);
});

test('Poison: stacks up to three and lasts longer, then a poisoned monster has less armor', () => {
	const r = opened(1);
	const one = cast(r, r.ledger, 'poison');
	assert.deepEqual([fxOf(one).poison?.stacks, fxOf(one).poison?.leftSec], [1, 24]);
	const two = cast(r, one, 'poison', 19);
	assert.equal(fxOf(two).poison?.stacks, 2, 'a recast while it works adds a stack');
	assert.equal(fxOf(cast(opened(0), opened(0).ledger, 'poison')).poison?.stacks, undefined, 'no stacks before the breakthrough');
	// armor: a boss with armor takes more from the same hits once its armor is cut
	const boss = { monsters: [{ type: 'bossGreatAuroch' as const, level: 15 }] };
	const withCut = opened(2, boss);
	const withoutCut = opened(1, boss);
	const dmg = (x: Run) => lost(x, advance(x, cast(x, x.ledger, 'poison'), 25));
	assert.ok(dmg(withCut) > dmg(withoutCut), `${dmg(withCut)} vs ${dmg(withoutCut)}`);
});

test('Evil Eye: a deeper curse, then the cursed monster cannot crit', () => {
	const plain = opened(0);
	const deep = opened(1);
	near(fxOf(cast(deep, deep.ledger, 'evil_eye')).curse!.pct / fxOf(cast(plain, plain.ledger, 'evil_eye')).curse!.pct, 1.5, 0.001, 'depth');
	const second = opened(2);
	assert.equal(fxOf(cast(second, second.ledger, 'evil_eye')).curse?.noCrit, true);
	assert.equal(fxOf(cast(deep, deep.ledger, 'evil_eye')).curse?.noCrit, undefined);
});

test('Comet: harder on a monster below 30% HP, and a kill refunds part of the cooldown', () => {
	const low = (f: FightRecord) => {
		f.monsterHp = f.monsterMaxHp * 0.2;
	};
	const amount = (stage: number, patch = low) => {
		const r = opened(stage, {}, patch);
		return cast(r, r.ledger, 'comet').combat!.log.find((e) => e.kind === 'skill' && e.id === 'comet')!.amount!;
	};
	near(amount(1) / amount(0), 1.5, 0.1, 'the finisher');
	near(amount(1, (f) => void f) / amount(0, (f) => void f), 1, 0.001, 'a healthy monster is hit as before');
	const kills = (f: FightRecord) => {
		f.monsterHp = 1;
	};
	const full = opened(1, {}, kills);
	const refunded = opened(2, {}, kills);
	const cd = (r: Run) => cast(r, r.ledger, 'comet').combat!.cd.comet ?? 0;
	near(cd(refunded), cd(full) * 0.5, 0.01, 'half of the cooldown back');
});

test('Starburst: crits hit harder, then each crit gives mana', () => {
	let plain = 0;
	let harder = 0;
	let manaPlain = 0;
	let manaBack = 0;
	for (let n = 0; n < 12; n++) {
		const seed = { seed: `star-${n}` };
		const a = opened(0, seed);
		const b = opened(1, seed);
		const c = opened(2, seed);
		plain += lost(a, advance(a, cast(a, a.ledger, 'starburst'), 12));
		harder += lost(b, advance(b, cast(b, b.ledger, 'starburst'), 12));
		manaPlain += advance(b, cast(b, b.ledger, 'starburst'), 12).combat!.mp;
		manaBack += advance(c, cast(c, c.ledger, 'starburst'), 12).combat!.mp;
	}
	assert.ok(harder > plain, `${harder} vs ${plain}`);
	assert.ok(manaBack > manaPlain, `${manaBack} vs ${manaPlain}`);
});

test('Whirlwind: a second burst follows, then hits heal during it', () => {
	const first = opened(1);
	const plain = opened(0);
	const afterFirst = advance(first, cast(first, first.ledger, 'whirlwind'), 1 + SKILL_EFFECT_SEC.hasteSec + 1);
	near(fxOf(afterFirst).haste!.leftSec, SKILL_EFFECT_SEC.hasteSec / 2 - 1, 0.6, 'the second burst is running');
	assert.equal(fxOf(advance(plain, cast(plain, plain.ledger, 'whirlwind'), 1 + SKILL_EFFECT_SEC.hasteSec + 1)).haste, undefined, 'a single burst ends');
	assert.equal(fxOf(advance(first, afterFirst, 1 + SKILL_EFFECT_SEC.hasteSec * 1.5 + 1)).haste, undefined, 'and the second does not start a third');
	const second = opened(2);
	const hurt = (r: Run) => ({ ...r.ledger, combat: { ...r.ledger.combat!, hp: 80 } });
	const leech = advance(second, cast(second, hurt(second), 'whirlwind'), 8).combat!.hp;
	const none = advance(first, cast(first, hurt(first), 'whirlwind'), 8).combat!.hp;
	assert.ok(leech > none, `${leech} vs ${none}`);
});

test('Jade Spire: the ward reflects damage, and renews once when it breaks', () => {
	const paladin = { playerClass: 'paladin' as const };
	const none = opened(0, paladin);
	const reflect = opened(1, paladin);
	const hp = (r: Run) => advance(r, cast(r, r.ledger, 'jade_spire'), 9).combat!.fight!.monsterHp;
	assert.ok(hp(reflect) < hp(none), 'the monster took the reflected damage');
	const boss = { playerClass: 'paladin' as const, monsters: [{ type: 'bossGreatAuroch' as const, level: 15 }] };
	const renew = opened(2, boss);
	const up = cast(renew, renew.ledger, 'jade_spire');
	const weak = { ...up, combat: { ...up.combat!, fight: { ...fightOf(up), skillFx: { ...fxOf(up), ward: { ...fxOf(up).ward!, hp: 1 } } } } };
	const broke = advance(renew, weak, 8);
	assert.ok(fxOf(broke).ward, 'a new ward stands where the old one broke');
	assert.ok((fxOf(broke).ward?.leftSec ?? 99) <= SKILL_EFFECT_SEC.wardSec / 2);
	const norenew = opened(1, boss);
	const up1 = cast(norenew, norenew.ledger, 'jade_spire');
	const weak1 = { ...up1, combat: { ...up1.combat!, fight: { ...fightOf(up1), skillFx: { ...fxOf(up1), ward: { ...fxOf(up1).ward!, hp: 1 } } } } };
	assert.equal(fxOf(advance(norenew, weak1, 8)).ward, undefined, 'without the second breakthrough it just breaks');
});

test('Chain Orbs: a third strike, then the orbs slow the monster', () => {
	const ranger = { playerClass: 'ranger' as const };
	const swings = (l: Ledger) => l.combat!.log.filter((e) => e.kind === 'hit' || e.kind === 'crit' || e.kind === 'super').length;
	const counts = [0, 1, 2].map((stage) => {
		const r = opened(stage, ranger);
		return swings(cast(r, r.ledger, 'chain_orbs'));
	});
	assert.equal(counts[1], counts[0] + 1, 'one more strike');
	const second = opened(2, ranger);
	const slowed = cast(second, second.ledger, 'chain_orbs');
	assert.deepEqual([fxOf(slowed).slow?.pct, fxOf(slowed).slow?.leftSec], [25, 6]);
	const first = opened(1, ranger);
	assert.equal(fxOf(cast(first, first.ledger, 'chain_orbs')).slow, undefined);
});

test('Void Meteor: a shorter delay, then a burn is left behind', () => {
	const mage = { playerClass: 'mage' as const };
	const first = opened(1, mage);
	near(fxOf(cast(first, first.ledger, 'void_meteor')).meteor!.inSec, 1.5, 0.001, 'the delay');
	const second = opened(2, mage);
	const landed = advance(second, cast(second, second.ledger, 'void_meteor'), 4);
	assert.ok(landed.combat!.log.some((e) => e.kind === 'skill' && e.id === 'void_meteor' && e.amount !== undefined));
	assert.ok(fxOf(landed).burn, 'the burn it left');
	near(
		fxOf(landed).burn!.perSec,
		fightOf(second.ledger).profile.hit * fightOf(second.ledger).profile.attacksPerSec * 0.2,
		0.01,
		'a fifth of the hero damage a second',
	);
	const plain = opened(0, mage);
	assert.equal(fxOf(advance(plain, cast(plain, plain.ledger, 'void_meteor'), 6)).burn, undefined);
});

test('what the skills do to a monster raises the damage it takes by at most the cap, whatever stacks', () => {
	const hurtBy = (pct: number) => {
		const r = opened(0, {}, (f) => {
			f.skillFx = { exposed: { leftSec: 100, pct } };
		});
		return lost(r, advance(r, r.ledger, 6));
	};
	assert.ok(hurtBy(SKILL_EXPOSE_CAP_PCT) > hurtBy(0), 'the exposure works');
	near(hurtBy(80), hurtBy(SKILL_EXPOSE_CAP_PCT), 0.001, 'and stops at the cap');
});
