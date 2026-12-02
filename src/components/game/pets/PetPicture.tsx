import React from 'react';
import type { PetDef } from '@/catalog/pets';

/**
 * A pet's picture at a given height: its walking sheet cut out with CSS (animated while `walking`) or, for a pet without a sheet (Yuki), its single icon. Pure drawing, shared by the castle sprite and the Pets tab.
 * `mirrored` flips it horizontally (the pet walks the other way); `grey` is the locked look.
 */
const PetPicture: React.FC<{ pet: PetDef; size: number; walking?: boolean; mirrored?: boolean; grey?: boolean }> = ({
	pet,
	size,
	walking = false,
	mirrored = false,
	grey = false,
}) => {
	const filter = grey ? 'grayscale(1) brightness(0.55)' : undefined;
	const transform = mirrored ? 'scaleX(-1)' : undefined;
	const sheet = pet.sheet;
	if (!sheet) {
		return (
			// eslint-disable-next-line @next/next/no-img-element
			<img src={pet.icon} alt='' width={size} height={size} draggable={false} style={{ imageRendering: 'pixelated', transform, filter }} />
		);
	}
	const scale = size / sheet.frameH;
	const frameW = sheet.frameW * scale;
	return (
		<span
			className={`px-pet-frame${walking ? ' px-pet-walking' : ''}`}
			role='img'
			aria-hidden='true'
			style={
				{
					width: frameW,
					height: size,
					backgroundImage: `url(${sheet.src})`,
					backgroundSize: `${sheet.sheetW * scale}px ${sheet.sheetH * scale}px`,
					transform,
					filter,
					'--pet-frames': sheet.frames,
					'--pet-end': `${-sheet.frames * frameW}px`,
				} as React.CSSProperties
			}
		/>
	);
};

export default PetPicture;
