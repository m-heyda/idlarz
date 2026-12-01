import React, { useMemo } from 'react';
import { Button, Checkbox, HoverTip, ProgressBar } from '../../../../packages/design-system/src/components/primitives';
import { HintTooltip } from '../../../../packages/design-system/src/components/tooltips';
import { clearSlot, placeInSlot, skillCost, skillRows, skillText, slotViews, toggleAuto, type SkillRow, type SlotView } from '@/lib/skillsView';
import { SKILLS_REFUSAL_MESSAGE, type SkillsReport } from '@/lib/offline/skillsTypes';
import { notify } from '@/lib/notices';
import { useGameStore } from '@/stores/gameStore';
import { useSkillsStore } from '@/stores/skillsStore';
import '@/styles/Skills.css';

/** The tooltip of a skill: what it does at its level, what it costs, and what the next level would give */
const SkillTip: React.FC<{ row: SkillRow }> = ({ row }) => {
	const id = row.id;
	const next = row.maxed || id === 'heal' || id === 'stun' ? null : skillText(id, row.level + 1);
	return (
		<HintTooltip
			title={`${row.name}, level ${row.level}`}
			text={`${skillText(id, row.level)} (${skillCost(id, row.level)})${next ? ` Next level: ${next}` : ''} ${row.breakthroughs.map((b, i) => `Breakthrough ${i + 1} (level ${b.level}${b.reached ? ', done' : ''}): ${b.text}`).join(' ')}${row.atWall ? ` Its XP is full: break through with a ${row.breakCoreLabel} to go on.` : ''}`}
		/>
	);
};

const SlotCard: React.FC<{ index: number; view: SlotView; rows: SkillRow[]; busy: boolean; onClear: () => void; onAuto: () => void }> = ({
	index,
	view,
	rows,
	busy,
	onClear,
	onAuto,
}) => {
	const row = view.id ? rows.find((r) => r.id === view.id) : undefined;
	return (
		<div className='px-skill-slot' data-open={view.open ? 'true' : 'false'} data-filled={row ? 'true' : 'false'}>
			<span className='px-skill-slot-no'>Slot {index + 1}</span>
			{!view.open ? (
				<span className='px-skill-slot-note'>Opens at level {view.opensAt}</span>
			) : row ? (
				<>
					<HoverTip tip={<SkillTip row={row} />}>
						<button type='button' className='px-skill-slot-icon' aria-label={`Take ${row.name} out of slot ${index + 1}`} disabled={busy} onClick={onClear}>
							{/* eslint-disable-next-line @next/next/no-img-element */}
							<img src={row.icon} alt='' />
						</button>
					</HoverTip>
					<span className='px-skill-slot-name'>
						{row.name} <span className='px-skill-lv'>Lv {row.level}</span>
					</span>
					<Checkbox checked={view.auto} onChange={onAuto} label='Auto' disabled={busy} />
				</>
			) : (
				<span className='px-skill-slot-note'>Empty. Pick a skill below.</span>
			)}
		</div>
	);
};

const SkillLine: React.FC<{ row: SkillRow; slots: SlotView[]; busy: boolean; onPlace: (slot: number) => void; onUnlock: () => void; onBreak: () => void }> = ({
	row,
	slots,
	busy,
	onPlace,
	onUnlock,
	onBreak,
}) => {
	const dim = row.status === 'otherClass' || row.status === 'lowLevel';
	const state =
		row.status === 'otherClass'
			? `${row.classLabel} skill`
			: row.status === 'lowLevel'
				? `Unlocks at level ${row.unlockLevel}`
				: row.status === 'needsCore'
					? `Needs a ${row.coreLabel}`
					: row.status === 'canUnlock'
						? `Unlock with a ${row.coreLabel} (you have ${row.coresHave})`
						: row.kind === 'class'
							? `${row.classLabel} skill`
							: row.schoolLabel;
	return (
		<div className='px-skill-row' data-dim={dim ? 'true' : 'false'}>
			<HoverTip tip={<SkillTip row={row} />}>
				<div className='px-skill-who'>
					{/* eslint-disable-next-line @next/next/no-img-element */}
					<img className='px-skill-icon' src={row.icon} alt='' />
					<div className='px-skill-main'>
						<span className='px-skill-name'>
							{row.name} <span className='px-skill-lv'>Lv {row.level}</span>
						</span>
						<span className='px-skill-state'>{state}</span>
						{row.atWall && row.status === 'ready' && (
							<span className='px-skill-break'>
								<Button size='sm' tone='gold' disabled={busy || !row.canBreak} onClick={onBreak}>
									Break through
								</Button>
								<span className='px-skill-state'>
									{row.breakCoresHave > 0 ? `1 ${row.breakCoreLabel} (you have ${row.breakCoresHave})` : `Needs a ${row.breakCoreLabel}`}
								</span>
							</span>
						)}
					</div>
				</div>
			</HoverTip>
			<div className='px-skill-xp'>
				{row.maxed ? (
					<ProgressBar value={1} max={1} tone='xp' label='Max' height={14} />
				) : (
					<ProgressBar
						value={row.xpInto}
						max={row.xpStep}
						tone='xp'
						label={row.atWall ? 'Needs a breakthrough' : `${row.xpInto} / ${row.xpStep}`}
						height={14}
					/>
				)}
			</div>
			<div className='px-skill-actions'>
				{row.status === 'canUnlock' ? (
					<Button size='sm' tone='gold' disabled={busy} onClick={onUnlock}>
						Unlock
					</Button>
				) : row.status === 'ready' ? (
					slots.map((slot, i) => (
						<Button
							key={i}
							size='sm'
							tone={row.slot === i ? 'gold' : 'stone'}
							disabled={busy || !slot.open}
							title={slot.open ? `Put ${row.name} in slot ${i + 1}` : `Slot ${i + 1} opens at level ${slot.opensAt}`}
							onClick={() => onPlace(i)}
						>
							{i + 1}
						</Button>
					))
				) : null}
			</div>
		</div>
	);
};

/**
 * The Skills tab of the Hero window (IDL-420): the three loadout slots with Auto per slot, and every skill of the roster with its level, XP bar and what it takes to unlock. The server's skillbook (`useSkillsStore`) is all it shows; a click is a request to /api/skills
 * that the server judges again, and a refusal comes back as a notice. Slots and skills cannot be changed during a fight (the server says so too).
 */
const HeroSkills: React.FC = () => {
	const xp = useSkillsStore((state) => state.xp);
	const stage = useSkillsStore((state) => state.stage);
	const unlocked = useSkillsStore((state) => state.unlocked);
	const loadout = useSkillsStore((state) => state.slots);
	const auto = useSkillsStore((state) => state.auto);
	const cores = useSkillsStore((state) => state.cores);
	const report: SkillsReport = useMemo(() => ({ xp, stage, unlocked, slots: loadout, auto, cores }), [xp, stage, unlocked, loadout, auto, cores]);
	const busy = useSkillsStore((state) => state.busy);
	const change = useSkillsStore((state) => state.change);
	const heroLevel = useGameStore((state) => state.level.level);
	const playerClass = useGameStore((state) => state.playerClass);
	const inFight = useGameStore((state) => state.combat.fight !== null);
	const rows = skillRows(report, heroLevel, playerClass);
	const slots = slotViews(report, heroLevel);

	const guarded = (run: () => void) => () => {
		if (inFight) notify(SKILLS_REFUSAL_MESSAGE.in_fight, 'error');
		else run();
	};
	const setLoadout = (next: (string | null)[], auto: boolean[] = report.auto) => void change({ action: 'loadout', slots: next, auto });

	return (
		<div className='px-skills'>
			<div className='px-skills-head'>
				<strong>Skills</strong>
				<span>Skills level up as you use them in a fight. Put up to three in your slots; Auto casts them in slot order.</span>
			</div>
			<div className='px-skill-slots'>
				{slots.map((view, i) => (
					<SlotCard
						key={i}
						index={i}
						view={view}
						rows={rows}
						busy={busy}
						onClear={guarded(() => setLoadout(clearSlot(report.slots, i)))}
						onAuto={guarded(() => setLoadout(report.slots, toggleAuto(report.auto, i)))}
					/>
				))}
			</div>
			<div className='px-skill-list'>
				{rows.map((row) => (
					<SkillLine
						key={row.id}
						row={row}
						slots={slots}
						busy={busy}
						onPlace={(slot) => guarded(() => setLoadout(placeInSlot(report.slots, row.id, slot)))()}
						onUnlock={guarded(() => void change({ action: 'unlock', id: row.id }))}
						onBreak={() =>
							void change({ action: 'break', id: row.id }).then((done) => {
								if (done) notify(`${row.name} broke through: ${row.breakthroughs[row.stage]?.text ?? ''}`);
							})
						}
					/>
				))}
			</div>
		</div>
	);
};

export default HeroSkills;
