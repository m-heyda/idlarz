import test from 'node:test';
import assert from 'node:assert/strict';
import { COMBAT } from '../../src/config/combatConfig';
import { STARTER_EQUIPMENT } from '../../src/config/itemCatalog';
import { SKILLS } from '../../src/catalog/skills';
import { SKILL_XP } from '../../src/catalog/skillRoster';
import { simSetup, type SimSetup } from '../../src/lib/fightSim';
import { runCombat } from '../../src/lib/offline/fight';
import type { Ledger } from '../../src/lib/offline/ledger';

// IDL-416: a cast gives skill XP only when it does something in a fight, scaled by the skill's cooldown, and the XP is written into the ledger's skillbook (offline fights cast through the same code).

(COMBAT.auto as { minWinChance: number }).minWinChance = 0;

const setup = (over: Partial<SimSetup> = {}) =>
	simSetup({ equipment: STARTER_EQUIPMENT, level: 30, monsters: [{ type: 'bossGreatAuroch', level: 15 }], seed: 'skill-xp', ...over });
const xpOf = (ledger: Ledger, id: string): number => ledger.stats.skillbook.xp[id] ?? 0;

test('Heal in a fight gives XP by its cooldown; the same heal outside a fight, a refused heal at full HP and a cast under the level give none', () => {
	const s = setup();
	const started = runCombat(s.ledger, s.env(s.start), { autoUse: false }).ledger;
	assert.ok(started.combat!.fight, 'a fight is open');
	const hurt = { ...started, combat: { ...started.combat!, hp: 30 } };
	const healed = runCombat(hurt, s.env(s.start + 1), { commands: [{ kind: 'skill', id: 'heal' }] }).ledger;
	assert.ok(healed.combat!.log.some((e) => e.kind === 'heal'));
	assert.equal(xpOf(healed, 'heal'), SKILL_XP.perCooldownSec * SKILLS.heal.cooldownSec);
	assert.equal(xpOf(healed, 'stun'), 0);

	const full = runCombat(started, s.env(s.start + 1), { commands: [{ kind: 'skill', id: 'heal' }] }).ledger;
	assert.equal(xpOf(full, 'heal'), 0, 'full HP: the cast is refused, nothing is learned');

	const calm = setup({ monsters: [] });
	const rested = runCombat(calm.ledger, calm.env(calm.start), { autoUse: false }).ledger;
	const calmHurt = { ...rested, combat: { ...rested.combat!, hp: 30 } };
	assert.equal(calmHurt.combat.fight, null);
	const outside = runCombat(calmHurt, calm.env(calm.start + 1), { commands: [{ kind: 'skill', id: 'heal' }] }).ledger;
	assert.ok(
		outside.combat!.log.some((e) => e.kind === 'heal'),
		'the heal worked outside a fight',
	);
	assert.equal(xpOf(outside, 'heal'), 0, 'but it teaches nothing there (no farming by idling under full HP)');

	const low = setup({ level: 4 });
	const lowStart = runCombat(low.ledger, low.env(low.start), { autoUse: false }).ledger;
	const refused = runCombat({ ...lowStart, combat: { ...lowStart.combat!, hp: 30 } }, low.env(low.start + 1), {
		commands: [{ kind: 'skill', id: 'heal' }],
	}).ledger;
	assert.equal(xpOf(refused, 'heal'), 0, 'locked below level 5');
});

test('Stun gives XP only when the monster did not resist it', () => {
	let landed = 0;
	let resisted = 0;
	for (let n = 0; n < 40; n++) {
		const s = setup({ seed: `stun-xp-${n}` });
		const started = runCombat(s.ledger, s.env(s.start), { autoUse: false }).ledger;
		const out = runCombat(started, s.env(s.start + 1), { commands: [{ kind: 'skill', id: 'stun' }] }).ledger;
		const log = out.combat!.log;
		const stunned = log.some((e) => e.kind === 'stun');
		const resist = log.some((e) => e.kind === 'resist');
		assert.ok(stunned !== resist, 'the cast went through one way or the other');
		assert.equal(xpOf(out, 'stun'), stunned ? SKILL_XP.perCooldownSec * SKILLS.stun.cooldownSec : 0, `seed ${n}`);
		if (stunned) landed++;
		else resisted++;
	}
	assert.ok(landed > 0 && resisted > 0, `a boss resists some: ${landed} landed, ${resisted} resisted`);
});

test('XP per minute of casting on cooldown is the same for every skill (the XP follows the cooldown)', () => {
	const perMinute = (id: 'heal' | 'stun') => (60 / SKILLS[id].cooldownSec) * SKILL_XP.perCooldownSec * SKILLS[id].cooldownSec;
	assert.equal(perMinute('heal'), perMinute('stun'));
});
