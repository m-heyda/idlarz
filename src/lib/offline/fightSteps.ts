import { SKILLS } from '@/catalog/skills';
import { SKILL_ROSTER, SKILL_XP, skillAtLevel, type RosterSkillId } from '@/catalog/skillRoster';
import { SKILL_EFFECT_SEC } from '@/catalog/skillEffects';
import { addSkillXp, autoOf, isUsable, loadoutOf, skillLevel } from '@/lib/offline/skillbook';
import { COMBAT } from '@/config/combatConfig';
import { ITEM_CATALOG } from '@/catalog';
import { quickHealOf } from '@/catalog/buffs';
import { prestigeOfCore } from '@/lib/offline/prestigeOfCore';
import { armorAfterPen, armorReduction, autoUseUnlocked, leechHealAmount, mitigate, swing } from '@/lib/combat';
import { isBoss, modifiersOf, monsterStats, potionCooldownAgainst } from '@/lib/monsters';
import { masteryBonusesFor, type MasteryTotals } from '@/lib/mastery';
import { EPS, levelNow, maxHpNow, pushEvent, regenGain, rngFor, stockOf, type FightCtx } from '@/lib/offline/fightContext';
import type { CombatCommand, FightRecord, PlayerProfile, QueueResult, SkillFx } from '@/lib/offline/fightTypes';
import { engageTicket, queueTicket, restFor, unqueueTicket } from '@/lib/offline/fightTargets';
import { takeOne } from '@/lib/offline/inventory';
import { payKill } from '@/lib/offline/reward';
import { recordDeath } from '@/lib/offline/stats';

// SERVER ONLY. What happens inside a fight, one tick at a time: the swings of both sides, the skills, the potions, the end of a fight, the
// resting between fights and the player's commands. Each takes the request's `FightCtx` and changes its combat record (and its ledger: a kill
// pays, a potion leaves the bag).

const round1 = (value: number): number => Math.round(value * 10) / 10;

/** The mastery bonuses against the monster of an open fight, worked out once per fight (the claimed tiers cannot change while it runs). */
const masteryByFight = new WeakMap<object, MasteryTotals>();
const masteryOf = (ctx: FightCtx, f: NonNullable<FightCtx['c']['fight']>): MasteryTotals => {
	let totals = masteryByFight.get(f);
	if (!totals) {
		totals = masteryBonusesFor(f.type, ctx.ledger.stats.masteryClaimed, ctx.ledger.stats.biomeClaimed);
		masteryByFight.set(f, totals);
	}
	return totals;
};

const tickCooldowns = (ctx: FightCtx, dt: number): void => {
	const c = ctx.c;
	const next = { ...c.cd };
	for (const key of Object.keys(next) as (keyof typeof next)[]) next[key] = Math.max(0, (next[key] ?? 0) - dt);
	c.cd = next;
};

/** The profile a potion is judged on: the open fight's frozen numbers, else the saved ones. */
const profileOf = (ctx: FightCtx): PlayerProfile => (ctx.c.fight ? ctx.c.fight.profile : ctx.profileNow);

/** What a potion restores for this hero: its HP times the belt's Potion Power. */
const potionHeal = (ctx: FightCtx, id: string): number => quickHealOf(ITEM_CATALOG[id]) * (profileOf(ctx).potionPower ?? 1);

/** How long a Burn lasts after the critical hit that lit it (seconds) */
export const BURN_SEC = 3;

export const drink = (ctx: FightCtx, t: number, id: string): boolean => {
	const c = ctx.c;
	const healHp = potionHeal(ctx, id);
	if (!healHp || stockOf(ctx, id) < 1 || c.hp >= maxHpNow(ctx) - EPS) return false;
	if (c.fight && c.cd.potion > 0) return false;
	const healed = Math.min(healHp, maxHpNow(ctx) - c.hp);
	c.hp += healed;
	// Potion refund (a legendary's handler): in a fight the potion may stay in the bag, rolled from the fight's sealed stream (only drawn when the perk is worn, so no other fight changes)
	const refund = profileOf(ctx).potionRefundPct ?? 0;
	const refunded = !!c.fight && refund > 0 && rngFor(ctx, c.fight)() * 100 < refund;
	if (!refunded) ctx.ledger = { ...ctx.ledger, inv: takeOne(ctx.ledger.inv!, id) ?? ctx.ledger.inv! };
	if (c.fight) c.cd.potion = potionCooldownAgainst(c.fight.type, profileOf(ctx).potionCooldownSec ?? COMBAT.potionCooldownSec);
	pushEvent(ctx, t, 'potion', { id, amount: Math.round(healed) });
	return true;
};

/**
 * Skill XP for a cast that did something (IDL-416): `SKILL_XP.perCooldownSec` per second of the skill's cooldown, so every skill earns about the same XP per minute when cast on cooldown. Written into the skillbook of the
 * ledger's lifetime stats, so offline fights (which cast through this same code) count and a rebirth keeps it.
 */
const earnSkillXp = (ctx: FightCtx, id: RosterSkillId, cooldownSec: number): void => {
	const stats = ctx.ledger.stats;
	const skillbook = addSkillXp(stats.skillbook, id, SKILL_XP.perCooldownSec * cooldownSec);
	if (skillbook !== stats.skillbook) ctx.ledger = { ...ctx.ledger, stats: { ...stats, skillbook } };
};

/** The hero's frozen hit, times the multiple, with the Bestiary mastery bonus against this monster (the damage caps are already in `profile.hit`). */
const skillHitOf = (ctx: FightCtx, f: FightRecord, mult: number): number => f.profile.hit * mult * (1 + masteryOf(ctx, f).damage / 100);

/** What the monster's armor leaves of a hit (a hit is never under 1, as for a swing). */
const afterArmor = (f: FightRecord, raw: number): number => {
	const armor = armorAfterPen(monsterStats(f.type, f.level, f.elapsed).armor, f.profile.armorPenPct);
	return armor > 0 ? Math.max(1, round1(raw * (1 - armorReduction(armor)))) : raw;
};

/**
 * One strike of the hero on the open fight's monster: the rolled swing (crit and super crit), the mastery bonus and the armor, then the monster's HP, Life Leech and a legendary's Burn. The player's own swings and Chain Orbs
 * both land here, so a strike of a skill is a strike like any other. `critPoints` is the crit chance a Starburst adds (0 to 100).
 */
const strike = (ctx: FightCtx, t: number, f: FightRecord, hit: number, critPoints: number): number => {
	const p = f.profile;
	const rolled = swing(hit, { crit: Math.min(1, p.crit + critPoints / 100), superCrit: p.superCrit }, p.critExtra, rngFor(ctx, f));
	const kind = rolled.crit === 'none' ? 'hit' : rolled.crit;
	// Bestiary mastery: a permanent bonus against this monster (and its biome once the goal is claimed), `masteryBonusesFor`
	const raw = rolled.damage * (1 + masteryOf(ctx, f).damage / 100);
	const damage = afterArmor(f, raw);
	f.monsterHp = Math.max(0, f.monsterHp - damage);
	if (p.leechPct > 0) ctx.c.hp = Math.min(p.maxHp, ctx.c.hp + leechHealAmount(damage, p.leechPct));
	// a critical hit sets the monster alight for BURN_SEC; a new one refreshes it with its own hit (never stacks)
	if (p.burnPct && rolled.crit !== 'none') f.burn = { leftSec: BURN_SEC, perSec: (damage * p.burnPct) / 100 };
	pushEvent(ctx, t, kind, { amount: damage });
	return damage;
};

/**
 * A cast of a Skills v2 skill (IDL-417), judged like Heal and Stun: the character level, the cooldown and the mana, and in a fight only. The skill has to be usable by the account (`isUsable`: its class, or unlocked with a core) and the
 * numbers are its level's (`skillAtLevel`). A cast spends mana and starts the cooldown even when the monster resists it (Evil Eye); XP is earned only when the cast did something.
 * Returns false (nothing spent) when the skill cannot be cast now. No slot or loadout is checked here: the route that lets a player cast these comes with the slots (IDL-419, 420).
 */
const castRoster = (ctx: FightCtx, t: number, id: RosterSkillId): boolean => {
	const c = ctx.c;
	const f = c.fight;
	const book = ctx.ledger.stats.skillbook;
	if (!f || f.monsterHp <= 0 || !isUsable(book, id, levelNow(ctx), ctx.env.stored.core.playerClass)) return false;
	const s = skillAtLevel(id, skillLevel(book, id));
	if ((c.cd[id] ?? 0) > 0 || c.mp < s.manaCost) return false;
	const fx: SkillFx = { ...f.skillFx };
	let did = true;
	switch (SKILL_ROSTER[id].effect) {
		case 'burn':
			fx.burn = { leftSec: SKILL_EFFECT_SEC.burnSec, perSec: skillHitOf(ctx, f, s.power) };
			break;
		case 'poison':
			fx.poison = { leftSec: SKILL_EFFECT_SEC.poisonSec, perSec: skillHitOf(ctx, f, s.power) };
			break;
		case 'curse': {
			const resist = monsterStats(f.type, f.level).stunResist;
			if (resist > 0 && rngFor(ctx, f)() * 100 < resist) {
				pushEvent(ctx, t, 'resist');
				did = false;
			} else fx.curse = { leftSec: SKILL_EFFECT_SEC.curseSec, pct: s.power * 100 };
			break;
		}
		case 'ward':
			fx.ward = { hp: s.power * f.profile.maxHp, leftSec: SKILL_EFFECT_SEC.wardSec };
			break;
		case 'delayedHit':
			fx.meteor = { inSec: SKILL_EFFECT_SEC.delayedHitSec, mult: s.power };
			break;
		case 'attackSpeed':
			fx.haste = { leftSec: SKILL_EFFECT_SEC.hasteSec, pct: s.power };
			break;
		case 'critBoost':
			fx.focus = { leftSec: SKILL_EFFECT_SEC.focusSec, points: s.power };
			break;
		case 'hit': {
			const damage = afterArmor(f, skillHitOf(ctx, f, s.power));
			f.monsterHp = Math.max(0, f.monsterHp - damage);
			pushEvent(ctx, t, 'skill', { id, amount: damage });
			break;
		}
		case 'doubleStrike': {
			// two strikes, the second a share of a hit; the kill, if it is one, is paid on the next step
			const first = strike(ctx, t, f, f.profile.hit, fx.focus?.points ?? 0);
			if (f.monsterHp > 0) strike(ctx, t, f, f.profile.hit * s.power, fx.focus?.points ?? 0);
			pushEvent(ctx, t, 'skill', { id, amount: first });
			break;
		}
		default:
			return false;
	}
	f.skillFx = fx;
	if (did) earnSkillXp(ctx, id, s.cooldownSec);
	c.mp -= s.manaCost;
	c.cd[id] = s.cooldownSec;
	return true;
};

export const cast = (ctx: FightCtx, t: number, id: RosterSkillId): boolean => {
	if (id !== 'heal' && id !== 'stun') return castRoster(ctx, t, id);
	const c = ctx.c;
	const skill = SKILLS[id];

	if (!skill || levelNow(ctx) < skill.unlockLevel || c.cd[id] > 0 || c.mp < skill.manaCost) return false;
	if (skill.fightOnly && !c.fight) return false;
	if (id === 'heal') {
		const profile = c.fight ? c.fight.profile : ctx.profileNow;
		if (c.hp >= maxHpNow(ctx) - EPS) return false;
		const healed = Math.min(profile.heal, maxHpNow(ctx) - c.hp);
		c.hp += healed;
		pushEvent(ctx, t, 'heal', { amount: Math.round(healed) });
		// a heal only teaches in a fight: out of one it would be farmed by idling just under full HP
		if (c.fight) earnSkillXp(ctx, id, skill.cooldownSec);
	} else if (c.fight) {
		const stats = monsterStats(c.fight.type, c.fight.level);
		if (stats.stunResist > 0 && rngFor(ctx, c.fight)() * 100 < stats.stunResist) pushEvent(ctx, t, 'resist');
		else {
			c.fight.stunLeft = skill.stunSec ?? 0;
			pushEvent(ctx, t, 'stun', { amount: skill.stunSec ?? 0 });
			earnSkillXp(ctx, id, skill.cooldownSec);
		}
	}
	c.mp -= skill.manaCost;
	c.cd[id] = skill.cooldownSec;
	return true;
};

/** The `SkillFx` key a skill's effect leaves on the fight while it works (an effect that is already working is not cast again) */
const FX_KEY: Partial<Record<(typeof SKILL_ROSTER)[RosterSkillId]['effect'], keyof SkillFx>> = {
	burn: 'burn',
	poison: 'poison',
	curse: 'curse',
	ward: 'ward',
	delayedHit: 'meteor',
	attackSpeed: 'haste',
	critBoost: 'focus',
};

/**
 * Whether a skill's own Auto trigger says to cast it now (the cooldown, the mana and the level are judged by {@link cast}). Each skill has one built-in rule and the player sets none:
 * Heal below `COMBAT.auto.healBelowHpPct` % HP, Stun whenever it is ready and the monster is not already stunned, Jade Spire's ward below `wardBelowHpPct` % HP with none up, and every other skill whenever it is ready and its effect
 * is not still working (a burn, a poison, a curse, a meteor on its way, a haste or a crit boost); Comet and Chain Orbs, which leave nothing behind, whenever they are ready. Only in a live fight.
 */
const autoWants = (ctx: FightCtx, id: RosterSkillId): boolean => {
	const f = ctx.c.fight;
	if (!f || f.monsterHp <= 0) return false;
	const hpPct = (ctx.c.hp / maxHpNow(ctx)) * 100;
	const effect = SKILL_ROSTER[id].effect;
	if (effect === 'heal') return hpPct < COMBAT.auto.healBelowHpPct;
	if (effect === 'stun') return COMBAT.auto.stunWhenReady && f.stunLeft <= 0;
	const key = FX_KEY[effect];
	if (key && f.skillFx?.[key]) return false;
	return effect === 'ward' ? hpPct < COMBAT.auto.wardBelowHpPct : true;
};

/**
 * Auto-use's rules for one tick: a potion below the HP line, then the skills of the loadout. It drinks the best-fitting potion by what the potion restores for this hero (the belt's Potion Power included) and waits out the shared cooldown the belt shortens (`profile.potionCooldownSec`); it picks among every healing potion in the bag, not only the ones on the hotkey bar.
 * The skills (IDL-419) follow the loadout in **slot order**, so when mana is short the earlier slot gets it: each slot whose Auto is on (`autoOf`, per slot, on unless the player turned it off) and whose skill's own trigger holds ({@link autoWants}) is cast.
 * A character that never chose a loadout has Heal in slot 1 and Stun in slot 2, so it plays as it always did. The one Auto-use switch of the Hero window (`CombatState.autoUse`) stays the master: off, nothing here runs.
 *
 * @category Combat/Potions and skills
 * @order 3
 */
export const autoUse = (ctx: FightCtx, t: number): void => {
	const c = ctx.c;
	const hpPct = (c.hp / maxHpNow(ctx)) * 100;
	if (c.cd.potion <= 0 && hpPct < COMBAT.auto.potionBelowHpPct) {
		const missing = maxHpNow(ctx) - c.hp;
		const options = ctx.potionIds.filter((id) => stockOf(ctx, id) > 0).sort((a, b) => potionHeal(ctx, a) - potionHeal(ctx, b));
		const fit = options.find((id) => potionHeal(ctx, id) >= missing) ?? options[options.length - 1];
		if (fit) drink(ctx, t, fit);
	}
	const book = ctx.ledger.stats.skillbook;
	const auto = autoOf(book);
	loadoutOf(book, levelNow(ctx), ctx.env.stored.core.playerClass).forEach((id, slot) => {
		if (id && auto[slot] && autoWants(ctx, id)) cast(ctx, t, id);
	});
};

/**
 * Closes the open fight as `defeated`, `timeout` or `retreat`: a defeat sets HP to 30% of max, a defeat or timeout starts the monster's retry cooldown (300 s, a boss 600 s) and the queue is cleared; the monster stays on the map.
 *
 * **Defeat streak**: auto-battle stays on after a defeat. Each defeat adds one to `CombatState.defeatStreak`; a win resets it; at `COMBAT.auto.pauseAfterDefeats` (3) defeats in a row auto-battle is switched off, a `paused` event is logged (the browser says 'Auto-battle paused: 3 defeats in a row') and the count starts again. A timeout or a retreat neither adds nor resets. The player turns the switch back on.
 *
 * @category Combat/A fight
 * @order 7
 */
export const endFight = (ctx: FightCtx, t: number, kind: 'defeated' | 'timeout' | 'retreat'): void => {
	const c = ctx.c;
	const f = c.fight!;
	pushEvent(ctx, t, kind, { n: f.n, type: f.type, level: f.level });
	if (kind !== 'retreat') {
		if (kind === 'defeated') {
			ctx.ledger = { ...ctx.ledger, stats: recordDeath(ctx.ledger.stats, f.type) };
			c.hp = Math.round(f.profile.maxHp * COMBAT.knockoutHpFraction);
			c.defeatStreak = (c.defeatStreak ?? 0) + 1;
			if (c.defeatStreak >= COMBAT.auto.pauseAfterDefeats) {
				c.defeatStreak = 0;
				if (c.autoBattle) {
					c.autoBattle = false;
					pushEvent(ctx, t, 'paused');
				}
			}
		}
		c.retryAt[f.n] = t + (isBoss(f.type) ? COMBAT.auto.bossRetryCooldownSec : COMBAT.auto.retryCooldownSec);
	}
	c.fight = null;
	c.queue = []; // the hero lost, ran out the clock or left: the plan is off (a win keeps the queue)
};

/**
 * Venom for one tick: every poison stack costs `venom.pctPerSec` % of the hero's max HP per second, and the hero's regeneration is cut by `venom.regenCutPct` % while it lasts (applied in `fightStep` before the HP cap). The damage is reported as one `poison` event per second of the fight and when the poison runs out. No random numbers.
 */
const tickPoison = (
	ctx: FightCtx,
	t: number,
	dt: number,
	f: NonNullable<FightCtx['c']['fight']>,
	venom: NonNullable<ReturnType<typeof modifiersOf>['venom']>,
): void => {
	const c = ctx.c;
	const poison = f.poison!;
	const live = Math.min(dt, poison.leftSec);
	const damage = (poison.stacks * venom.pctPerSec * f.profile.maxHp * live) / 100;
	c.hp = Math.max(0, c.hp - damage);
	f.hurt = (f.hurt ?? 0) + damage;
	poison.acc += damage;
	poison.leftSec -= live;
	const over = poison.leftSec <= EPS;
	if (poison.acc >= 1 && (over || Math.floor(f.elapsed) > Math.floor(f.elapsed - dt))) {
		pushEvent(ctx, t, 'poison', { amount: round1(poison.acc) });
		poison.acc = 0;
	}
	if (over) delete f.poison;
};

/**
 * The skill effects that work on the monster, for one tick: the burn and the poison (damage over time, no armor), the meteor that lands when its delay is over, and every timer counting down. The effects are replaced by new objects,
 * never changed in place, so a projected copy of the fight cannot disturb the real one. A monster they finish is paid on this step, before it swings.
 */
const tickSkillFx = (ctx: FightCtx, t: number, dt: number, f: FightRecord): void => {
	const fx = f.skillFx;
	if (!fx) return;
	const next: SkillFx = {};
	for (const key of ['burn', 'poison'] as const) {
		const dot = fx[key];
		if (!dot) continue;
		const live = Math.min(dt, dot.leftSec);
		f.monsterHp = Math.max(0, f.monsterHp - dot.perSec * live);
		if (dot.leftSec - live > EPS) next[key] = { ...dot, leftSec: dot.leftSec - live };
	}
	if (fx.meteor) {
		if (fx.meteor.inSec - dt > EPS) next.meteor = { ...fx.meteor, inSec: fx.meteor.inSec - dt };
		else if (f.monsterHp > 0) {
			const damage = afterArmor(f, skillHitOf(ctx, f, fx.meteor.mult));
			f.monsterHp = Math.max(0, f.monsterHp - damage);
			pushEvent(ctx, t, 'skill', { id: 'void_meteor', amount: damage });
		}
	}
	if (fx.curse && fx.curse.leftSec - dt > EPS) next.curse = { ...fx.curse, leftSec: fx.curse.leftSec - dt };
	if (fx.ward && fx.ward.leftSec - dt > EPS && fx.ward.hp > 0) next.ward = { ...fx.ward, leftSec: fx.ward.leftSec - dt };
	if (fx.haste && fx.haste.leftSec - dt > EPS) next.haste = { ...fx.haste, leftSec: fx.haste.leftSec - dt };
	if (fx.focus && fx.focus.leftSec - dt > EPS) next.focus = { ...fx.focus, leftSec: fx.focus.leftSec - dt };
	if (Object.keys(next).length > 0) f.skillFx = next;
	else delete f.skillFx;
};

/**
 * One tick of the open fight. Returns when the fight ended.
 *
 * One tick of the open fight, in the order of the numbered list on {@link runCombat}.
 *
 * @category Combat/A fight
 * @order 6
 */
export const fightStep = (ctx: FightCtx, t: number, dt: number): void => {
	const { c, env } = ctx;
	const f = c.fight!;
	const p = f.profile;
	f.elapsed += dt;
	const monster = monsterStats(f.type, f.level, f.elapsed);
	// A fight opened before a balance change keeps its old max HP in the ledger: follow the monster's current max, keeping the share of HP left
	if (monster.maxHp > 0 && f.monsterMaxHp !== monster.maxHp) {
		if (f.monsterMaxHp > 0) f.monsterHp = Math.min(monster.maxHp, (f.monsterHp * monster.maxHp) / f.monsterMaxHp);
		f.monsterMaxHp = monster.maxHp;
	}
	const venom = modifiersOf(f.type).venom;
	// Venom cuts the regeneration for the part of the tick the poison is on, before the HP cap, so a hero at full HP loses nothing to the cut
	const cut = venom && f.poison ? (venom.regenCutPct / 100) * (Math.min(dt, f.poison.leftSec) / dt) : 0;
	c.hp = Math.min(p.maxHp, c.hp + (p.hpRegen * dt + regenGain(c, t - dt, dt)) * (1 - cut));
	c.mp = Math.min(p.maxMp, c.mp + p.mpRegen * dt);
	tickCooldowns(ctx, dt);
	if (f.timeLeftSec !== null) f.timeLeftSec = Math.max(0, f.timeLeftSec - dt);
	if (c.autoUse && autoUseUnlocked(ctx.ledger.rebirths, prestigeOfCore(ctx.env.stored.core))) autoUse(ctx, t);

	const stunned = Math.min(f.stunLeft, dt);
	f.stunLeft -= stunned;

	// Burn (a legendary's handler): the flames work first, so a monster they finish is not swung at
	if (f.burn) {
		const burned = Math.min(dt, f.burn.leftSec);
		f.monsterHp = Math.max(0, f.monsterHp - f.burn.perSec * burned);
		f.burn.leftSec -= burned;
		if (f.burn.leftSec <= EPS) delete f.burn;
	}

	// Skills v2: what the effects do this tick is read before their timers run down (a Whirlwind or a Starburst that ends this tick still works for it)
	const haste = 1 + (f.skillFx?.haste?.pct ?? 0) / 100;
	const focus = f.skillFx?.focus?.points ?? 0;
	const curse = 1 - Math.min(100, f.skillFx?.curse?.pct ?? 0) / 100;
	tickSkillFx(ctx, t, dt, f);

	// the player's swings
	f.playerTimer += dt;
	const period = 1 / Math.max(0.05, p.attacksPerSec * haste);
	while (f.playerTimer >= period - EPS && f.monsterHp > 0) {
		f.playerTimer -= period;
		strike(ctx, t, f, p.hit, focus);
	}
	if (f.monsterHp <= 0) {
		const paid = payKill(env.secret, env.userId, ctx.ledger, env.stored, f.n, t, { elapsedSec: f.elapsed, flawless: !(f.hurt && f.hurt > 0) });
		if (!paid) return endFight(ctx, t, 'retreat');
		ctx.ledger = paid.ledger;
		// Heal on Kill: a share of max HP comes back the moment the monster dies
		if (p.healOnKillPct) c.hp = Math.min(p.maxHp, c.hp + (p.maxHp * p.healOnKillPct) / 100);
		pushEvent(ctx, t, 'won', {
			n: f.n,
			type: f.type,
			level: paid.payout.level,
			reward: {
				gold: paid.payout.gold,
				xp: paid.payout.xp,
				hide: paid.payout.hide,
				items: paid.payout.items,
				stored: paid.payout.stored,
				convertedGold: paid.payout.convertedGold,
				autoSold: paid.payout.autoSold,
				pity: paid.payout.pity,
				lucky: paid.payout.lucky,
			},
		});
		c.fight = null;
		c.defeatStreak = 0;
		return;
	}

	// Venom: the poison costs HP every tick and cuts the regeneration that ticked above (the cut is taken back out of what this tick gave)
	if (venom && f.poison) tickPoison(ctx, t, dt, f, venom);

	// the monster's swings (a stunned monster does not wind up)
	f.monsterTimer += dt - stunned;
	const every = 1 / Math.max(0.01, monster.attackSpeed);
	while (f.monsterTimer >= every - EPS && c.hp > 0) {
		f.monsterTimer -= every;
		const rng = rngFor(ctx, f);
		if (p.dodge > 0 && rng() >= 1 - p.dodge) {
			pushEvent(ctx, t, 'dodged');
			continue;
		}
		const crit = monster.critChance > 0 && rng() >= 1 - monster.critChance / 100;
		const dealt = round1(
			mitigate(crit ? Math.round(monster.attack * monster.critMult) : monster.attack, p.armor) * (1 - masteryOf(ctx, f).defense / 100) * curse,
		);
		// Jade Spire: the ward takes the hit first
		const ward = f.skillFx?.ward;
		const absorbed = ward ? Math.min(ward.hp, dealt) : 0;
		if (ward) f.skillFx = { ...f.skillFx, ward: { ...ward, hp: ward.hp - absorbed } };
		const amount = round1(dealt - absorbed);
		c.hp = Math.max(0, c.hp - amount);
		f.hurt = (f.hurt ?? 0) + amount;
		pushEvent(ctx, t, 'hurt', { amount, crit });
		// Thorns: a share of what the hit did comes back on the monster; the kill is paid on the next step, so no more swings from a dead monster
		if (p.thornsPct) {
			f.monsterHp = Math.max(0, f.monsterHp - (amount * p.thornsPct) / 100);
			if (f.monsterHp <= 0) break;
		}
		if (venom) f.poison = { stacks: Math.min(venom.maxStacks, (f.poison?.stacks ?? 0) + 1), leftSec: venom.durationSec, acc: f.poison?.acc ?? 0 };
	}
	if (c.hp <= 0) endFight(ctx, t, 'defeated');
	else if (f.timeLeftSec === 0 || f.elapsed >= (f.timeLeftSec === null ? COMBAT.maxRegularFightSec : COMBAT.maxFightSec)) endFight(ctx, t, 'timeout');
};

/** One stretch of resting with no fight open: HP and mana come back, the cooldowns run. Returns how long it lasted. */
export const idleStep = (ctx: FightCtx, t: number, now: number): number => {
	const { c, profileNow } = ctx;
	const dt = restFor(ctx, t, now);
	c.hp = Math.min(profileNow.maxHp, c.hp + (COMBAT.regenPerSec + profileNow.hpRegen) * dt + regenGain(c, t, dt));
	c.mp = Math.min(profileNow.maxMp, c.mp + profileNow.mpRegen * dt);
	tickCooldowns(ctx, dt);
	return dt;
};

/**
 * One thing the player asked for by hand, at the clock's time `t`: a potion, a skill, a click on a monster or a monster taken out of the
 * queue. Returns what a click did to the queue (undefined: nothing to report). A click does nothing while the server is `behind` (the fight
 * the browser sees is not the one the click was made on).
 */
export const applyCommand = (ctx: FightCtx, t: number, command: CombatCommand, behind: boolean): QueueResult | undefined => {
	const c = ctx.c;
	if (command.kind === 'potion') drink(ctx, t, command.id);
	else if (command.kind === 'fight') {
		if (!behind) {
			if (c.fight || c.hp <= 0 || c.queue.length > 0) {
				// a fight is open (or the hero is resting before the queue's next one): the click joins the line
				if (c.fight || c.queue.length > 0) return queueTicket(ctx, command.n);
			} else engageTicket(ctx, t, command.n);
		}
	} else if (command.kind === 'unqueue') {
		if (unqueueTicket(ctx, command.n)) return 'removed';
	} else if (loadoutOf(ctx.ledger.stats.skillbook, levelNow(ctx), ctx.env.stored.core.playerClass).includes(command.id)) cast(ctx, t, command.id);
	// a skill that is not in a slot the hero has open is not cast, whoever asks (the hotbar only shows the loadout; a forged request gets nothing)
	return undefined;
};
