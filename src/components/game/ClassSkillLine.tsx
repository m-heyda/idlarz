import React from 'react';
import { classSkillOf } from '@/lib/skillsView';

/** The skill a class brings from level 1, as one line with its picture (the new-hero screen and the change-class window). Nothing for an unknown class. */
const ClassSkillLine: React.FC<{ playerClass: string | null | undefined }> = ({ playerClass }) => {
	const skill = classSkillOf(playerClass);
	if (!skill) return null;
	return (
		<span className='class-skill' data-testid='class-skill'>
			{/* eslint-disable-next-line @next/next/no-img-element */}
			<img className='class-skill-icon' src={skill.icon} alt='' />
			<span>
				<strong>{skill.name}</strong> (class skill): {skill.line}
			</span>
		</span>
	);
};

export default ClassSkillLine;
