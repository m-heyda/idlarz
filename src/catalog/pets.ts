/**
 * A pet of the catalog (pure config). A pet gives no stat, drops from nothing and is never sold; it exists in an account only when the server granted it (`applyPets`): the special pet Yuki to one account, every other pet to whoever earned its deed (`unlock`).
 * A deed pet may also help (`automation`, see `src/lib/petAutomation.ts`); Yuki never does, she is cosmetic only.
 * Ids are append-only (a save or ledger may name one forever); retire a pet with a flag, never by removing or renaming its id.
 *
 * The letter that comes with a special pet is **not** here: this file is in the browser bundle for everyone, so the letter lives in `src/lib/offline/petLetters.ts` (server only) and reaches only the account it is for.
 *
 * @category Progression/Pets
 * @order 1
 */
export interface PetDef {
	id: string;
	name: string;
	/** Path of the pixel icon under `public/` (`public/pixel/pets/`) */
	icon: string;
	/** Which way the artwork faces by default; the sprite is mirrored when the pet walks the other way */
	facing: 'left' | 'right';
	/** How an account gets it: `account` is the server's gift to one account (never a deed), `deed` is the achievement tier whose earning grants it (also for a player who earned the tier long ago: the server checks the earned list) */
	unlock: { account: true } | { deed: string };
	/** One line for the Pets tab: what the pet does */
	about: string;
	/** The walking sprite sheet (a pet without one is drawn from `icon`): frames run left to right along the top row of the sheet */
	sheet?: PetSheet;
	/** The chore the pet does for its owner while it is the chosen pet and the game is open; none for a cosmetic pet */
	automation?: PetAutomationId;
	/** What the pet says now and then while it walks on the map (a speech bubble, every few minutes, never the same phrase twice in a row) */
	speech: readonly string[];
}

export interface PetSheet {
	/** Path under `public/` */
	src: string;
	frameW: number;
	frameH: number;
	/** The whole sheet's size in px, so the frames can be cut out with CSS */
	sheetW: number;
	sheetH: number;
	/** Frames of the walk (in the top row) */
	frames: number;
}

/** The chores a pet can do: break the rocks on the map, open the chests on the map, sell the bag's junk, claim ready deeds. */
export type PetAutomationId = 'mineRocks' | 'openChests' | 'sellJunk' | 'claimDeeds';

/** Every pet. Append only. */
export const PETS: readonly PetDef[] = [
	{
		id: 'yuki',
		name: 'Yuki',
		icon: '/pixel/pets/kaczkawu_dog.png',
		facing: 'right',
		unlock: { account: true },
		about: 'A gift for you. Cosmetic: she only keeps you company.',
		speech: [
			"Woow! We're getting a bigger kingdom! Nie!",
			'Woof! Is it dinner time? It is always dinner time.',
			'I guarded the castle. Mostly from a butterfly.',
			'Did you see that slime? I barked at it. It did not care.',
			'Pet me! ...Now! ...Okay, now again!',
			"I buried your old sword. You're welcome.",
			'New loot?! Is any of it a bone?',
			'Big numbers! I like big numbers! Woof!',
			'Your offline gains are my favourite smell.',
			'I would help you fight, but I am a very good boy, and good boys supervise.',
			"Is the king asleep? I'll just sit on the throne for a bit.",
			'Sniff sniff... that tile has treasure. Probably. Maybe a sock.',
			'You work so hard! Have a tail wag!',
			'Level up?! Zoomies time!',
			'One more upgrade and then we walk, right? RIGHT?',
		],
	},
	{
		id: 'dachshund',
		name: 'Dachshund',
		icon: '/pixel/pets/dachshund_walk.png',
		facing: 'right',
		unlock: { deed: 'rockhound_1000' },
		about: 'Digs for you: breaks the rocks on the map (5 hits a second) while you play.',
		sheet: { src: '/pixel/pets/dachshund_walk.png', frameW: 64, frameH: 64, sheetW: 512, sheetH: 64, frames: 8 },
		automation: 'mineRocks',
		speech: [
			'Rock! ROCK! Mine!',
			'I was born to dig. Also to nap.',
			'That one looked at me funny. Dug it up.',
			'Short legs, big pickaxe energy.',
			'Is there a bone inside? There is always a bone inside.',
			'Crystals! Shiny! I am not allowed to eat them.',
			'Boss, I worked through lunch. Treat?',
			'Dig dig dig. Nobody asked me to stop, so I did not.',
		],
	},
	{
		id: 'cat',
		name: 'Cat',
		icon: '/pixel/pets/cat_walk.png',
		facing: 'right',
		unlock: { deed: 'treasure_3000' },
		about: 'Sniffs out treasure: walks to the chests on the map and opens them.',
		sheet: { src: '/pixel/pets/cat_walk.png', frameW: 64, frameH: 64, sheetW: 512, sheetH: 64, frames: 8 },
		automation: 'openChests',
		speech: [
			'Chest. Mine now. Obviously.',
			'I knocked something off the table. It was a chest.',
			'Do not look at me. I am working. Quietly.',
			'Everything shiny is, legally, a cat toy.',
			'Another chest? Please. I open them in my sleep.',
			'Purr. That is the sound of loot.',
			'I will open it when I feel like it. Now I feel like it.',
			'If it fits, I open it.',
		],
	},
	{
		id: 'hamster',
		name: 'Hamster',
		icon: '/pixel/pets/hamster_walk.png',
		facing: 'right',
		unlock: { deed: 'hoarder_250k' },
		about: 'Tidies the bag: sells the junk to the merchant every few minutes.',
		sheet: { src: '/pixel/pets/hamster_walk.png', frameW: 64, frameH: 64, sheetW: 512, sheetH: 64, frames: 8 },
		automation: 'sellJunk',
		speech: [
			'Your bag was full of junk. Not any more!',
			'Cheeks full. Pockets full. Bag: empty. Perfect.',
			'I stuffed the gold in my cheeks. For safekeeping.',
			'Squeak! That is hamster for "good price".',
			'Junk out, coins in. My favourite trade.',
			'I counted the coins twice. Then again.',
			'Wheel time! ...After the next sale.',
			'Never throw anything away. Sell it!',
		],
	},
	{
		id: 'rabbit',
		name: 'Rabbit',
		icon: '/pixel/pets/rabbit_sheet.png',
		facing: 'right',
		unlock: { deed: 'gooddeeds_25' },
		about: 'Keeps the Hall of Deeds: claims the deeds that are ready, every minute.',
		sheet: { src: '/pixel/pets/rabbit_sheet.png', frameW: 32, frameH: 32, sheetW: 96, sheetH: 64, frames: 3 },
		automation: 'claimDeeds',
		speech: [
			'A new deed is ready! I claimed it!',
			'Hop hop, gems for you!',
			'I read the Hall of Deeds so you do not have to.',
			'Carrots are a deed too, right?',
			'Nothing to claim? I will wait. Hop.',
			'Twitch twitch. I smell an achievement.',
			'Every deed counts. Every hop counts.',
			'Do not forget the daily bonus!',
		],
	},
];

/** The pet with this id, or undefined (an id a newer server knows and this build does not). */
export const petById = (id: string): PetDef | undefined => PETS.find((pet) => pet.id === id);

/** Whether `id` names a pet of the catalog. */
export const isPetId = (id: unknown): id is string => typeof id === 'string' && PETS.some((pet) => pet.id === id);

/** The pets whose unlock deed is among these earned achievement ids (catalog order). The server grants exactly these on top of the special gift. */
export const petsUnlockedBy = (earned: readonly string[]): string[] =>
	PETS.filter((pet) => 'deed' in pet.unlock && earned.includes(pet.unlock.deed)).map((pet) => pet.id);
