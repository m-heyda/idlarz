import React from 'react';
import { achievementById } from '@/catalog/achievements';
import { PETS, type PetDef } from '@/catalog/pets';
import PetPicture from '@/components/game/pets/PetPicture';
import { usePetStore } from '@/stores/petStore';
import '@/styles/Pets.css';

/** The size a pet is drawn at in its card, in px */
const SHOWN_PX = 96;

/** What a locked pet asks for: the description of its unlock deed tier */
const unlockLine = (pet: PetDef): string => {
	if (!('deed' in pet.unlock)) return '';
	return achievementById(pet.unlock.deed)?.description ?? 'Earn its deed.';
};

/**
 * The Pets tab of the Hero window. Every pet a deed unlocks is listed: owned ones in colour with what they do and a button to choose the one that walks the map, the others greyed with the deed that unlocks them.
 * The special pet of one player (Yuki) is the server's grant (`usePetStore().owned`); for everyone else she does not show at all, not even as a locked card.
 */
const HeroPets: React.FC = () => {
	const owned = usePetStore((state) => state.owned);
	const active = usePetStore((state) => state.active);
	const helps = usePetStore((state) => state.helps);
	const shown = PETS.filter((pet) => 'deed' in pet.unlock || owned.includes(pet.id));
	return (
		<div className='px-pets'>
			<div className='px-pets-head'>
				<strong>Pets</strong>
				<span>Earn pets with deeds. Choose one to walk your castle (and, for a helper pet, to work while you play).</span>
				<span className='px-pets-one'>Only one pet can walk with you at a time, and only that pet&apos;s bonus works.</span>
			</div>
			<div className='px-pets-grid'>
				{shown.map((pet) => {
					const mine = owned.includes(pet.id);
					const walking = mine && active === pet.id;
					return (
						<div className='px-pet-card' data-owned={mine ? 'true' : 'false'} data-active={walking ? 'true' : 'false'} key={pet.id}>
							<PetPicture pet={pet} size={SHOWN_PX} grey={!mine} />
							<span className='px-pet-name'>{pet.name}</span>
							{pet.automation ? (
								<span className='px-pet-bonus'>
									<b>{walking ? 'Active bonus' : 'Bonus'}</b>
									{pet.about}
								</span>
							) : (
								<span className='px-pet-note'>{pet.about}</span>
							)}
							{mine ? (
								<>
									{walking && pet.automation && (
										<label className='px-pet-note'>
											<input type='checkbox' checked={helps} onChange={(e) => usePetStore.getState().setHelps(e.target.checked)} /> Pet helps
										</label>
									)}
									<button className='px-pet-pick' disabled={walking} onClick={() => void usePetStore.getState().select(pet.id)}>
										{walking ? 'Walking with you' : 'Choose'}
									</button>
								</>
							) : (
								<span className='px-pet-note'>
									<b>Locked.</b> {unlockLine(pet)}
								</span>
							)}
						</div>
					);
				})}
			</div>
		</div>
	);
};

export default HeroPets;
