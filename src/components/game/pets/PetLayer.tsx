import React from 'react';
import { TILE_SIZE } from '@/config/biomes';
import { petById } from '@/catalog/pets';
import { usePetStore } from '@/stores/petStore';
import { usePetWorkStore } from '@/stores/petWorkStore';
import PetPicture from './PetPicture';
import '@/styles/Pets.css';

/** The helper pet out on the map, in world px (a child of the world layer, like the rocks): where `PetAutomation` has it running, with its speech bubble. Nothing here takes a click. */
const PetLayer: React.FC = () => {
	const active = usePetStore((state) => state.active);
	const away = usePetWorkStore((state) => state.away);
	const x = usePetWorkStore((state) => state.x);
	const y = usePetWorkStore((state) => state.y);
	const facing = usePetWorkStore((state) => state.facing);
	const moving = usePetWorkStore((state) => state.moving);
	const said = usePetWorkStore((state) => state.said);
	const pet = active ? petById(active) : undefined;
	if (!pet || !away) return null;
	return (
		<div
			className='absolute pointer-events-none z-[7]'
			style={{ left: x * TILE_SIZE + TILE_SIZE / 2 - 20, top: y * TILE_SIZE + TILE_SIZE / 2 - 20, width: 40, height: 40 }}
			data-testid='pet-layer'
		>
			{said && (
				<div
					className='absolute bottom-full left-1/2 mb-1 w-max max-w-[170px] -translate-x-1/2 border-2 border-[#2a1f10] bg-[#f4ead0] px-2 py-1 text-center text-[11px] leading-tight text-[#2a1f10]'
					role='status'
				>
					{said}
				</div>
			)}
			<PetPicture pet={pet} size={40} walking={moving} mirrored={facing !== pet.facing} />
		</div>
	);
};

export default PetLayer;
