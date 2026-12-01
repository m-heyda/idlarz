import type { ItemDef } from '@/types/game';
import { SKILL_MATERIALS, SKILL_SCHOOL_LABEL } from '@/catalog/skillMaterials';

// Junk materials (IDL-312): trade goods with no use but the merchant. They stack without a practical limit (`JUNK_STACK`: one bag slot holds up to a trillion of one kind, so a junk material is one slot however much you carry), drop from monsters (config in `lib/loot/junkDrops.ts`) and are what the Bag's Sell junk button sells (`lib/loot/junk.ts`). The cheap ones are plentiful,
// the pricey ones are rare finds and the boss guarantees. Prices are placeholders for the balance pass.

/**
 * How many of a junk material fit in one bag slot (owner request 2026-11-24): effectively unlimited, so one kind of junk takes exactly one slot. A finite number on purpose (never `Infinity`: it must survive JSON and the sell maths):
 * a trillion of the priciest junk (2,400 gold each) is 2.4e15 gold, still exact in a double. Saves hold such a stack through `MAX_STACK_QTY` (sanitizeSave), old split stacks are merged on the next request (`mergeJunk`).
 *
 * @category Loot/Junk
 * @order 1
 */
export const JUNK_STACK = 1_000_000_000_000;

const junk = (id: string, name: string, sellValue: number, description: string, rarity: ItemDef['rarity'] = 'common'): ItemDef => ({
	id: `junk_${id}`,
	name,
	kind: 'consumable',
	rarity,
	tier: 0,
	stackMax: JUNK_STACK,
	sellValue,
	icon: `art_junk_${id}` as ItemDef['icon'],
	junk: true,
	description,
});

const SKILL_PRICE = { 1: 120, 2: 400, 3: 1500, 4: 5000 } as const;
const SKILL_RARITY = { 1: 'common', 2: 'uncommon', 3: 'rare', 4: 'epic' } as const;
const SKILL_FLAVOUR = {
	fire: 'It is warm in the hand and never goes out.',
	poison: 'It beads with something you do not want on your skin.',
	arcane: 'It hums at a pitch only the lamp seems to hear.',
	body: 'It beats faintly, like something that is not finished.',
} as const;

/** The skill materials (IDL-359): fragments and cores of the four schools. Ingredients of the crafting bag, so they cannot be sold; the price is only a floor for the loot tables. */
const SKILL_JUNK: ItemDef[] = SKILL_MATERIALS.map(({ school, tier, name, label }) =>
	junk(
		name,
		label,
		SKILL_PRICE[tier],
		tier === 1
			? `A splinter of ${SKILL_SCHOOL_LABEL[school]} power shaken loose from a boss. ${SKILL_FLAVOUR[school]}`
			: `Three pieces of the tier below, pressed into one. ${SKILL_FLAVOUR[school]}`,
		SKILL_RARITY[tier],
	),
);

export const JUNK_ITEMS: ItemDef[] = [
	junk('rubble', 'Chipped Rubble', 3, 'Rocks that used to be a wall. Or a hill. Nobody checked.'),
	junk('brush', 'Autumn Brush', 4, 'A bundle of dry twigs and red leaves. Burns badly, sells fine.'),
	junk('bones', 'Gnawed Bones', 5, 'Somebody has already had dinner here. The dog is still negotiating.'),
	junk('feather', 'Ragged Feather', 6, 'Too scruffy for a hat, too proud to be a duster.'),
	junk('scrap', 'Rusty Scrap', 8, 'Was a sword once. Now it is a lesson about maintenance.'),
	junk('tar', 'Tar Glob', 11, 'Sticky, black and smells of bad decisions. Shipwrights pay for it.'),
	junk('sand', 'Gritty Sand', 14, 'Fine sand that gets everywhere, including your boots. Glassblowers love it.'),
	junk('claw', 'Cracked Beast Claw', 45, 'It came off in the fight. The monster would like it back, but monsters do not file complaints.', 'uncommon'),
	junk('rose_dust', 'Rose Pigment', 140, 'A pink powder dyers whisper about. Do not sneeze.', 'uncommon'),
	junk('teal_crystals', 'Teal Crystal Cluster', 650, 'Glows faintly when nobody is looking, and a little when they are.', 'rare'),
	junk('amethyst', 'Void Amethyst Shard', 2400, 'A splinter of something that was never quite here. Collectors pay a royal breakfast for it.', 'epic'),

	// Monster ingredients (the Bestiary drop tables, `catalog/monsterDrops.ts`): junk today (the merchant buys them), the sub-ingredients of crafting later (IDL-358, IDL-226). The art is the spare resource set; ids are append-only.
	junk('bacon', 'Streaky Bacon', 12, 'Smells wonderful and has been in a pocket for days. A hearty meal waits for a cook with no standards.'),
	junk('blood', 'Vial of Blood', 14, 'Warm, which is the worrying part. Alchemists call it a base; everyone else calls it a vial.'),
	junk('horn', 'Curved Horn', 22, 'Polished by years of ramming things. The previous owner has no further use for it.'),
	junk('clay', 'Wet Clay', 6, 'Cold, heavy and very good at sticking to boots. Potters adore it.'),
	junk('sticks', 'Bundle of Sticks', 4, 'Tied with a bit of string. The best arrow shafts start as exactly this.'),
	junk('hollow_log', 'Hollow Log', 10, 'Something lived in it. Something may still live in it. Sold as is.'),
	junk('dried_herbs', 'Dried Herb Bundle', 7, 'Crumbles when looked at hard. Every apothecary swears it is the secret ingredient.'),
	junk('orange_mushrooms', 'Orange Caps', 13, 'They glow a little at dusk. Probably fine. Please do not taste one.'),
	junk('grapes', 'Wild Grapes', 8, 'Sour enough to make a ronin wince. They ferment into something much better.'),
	junk('carrot', 'Gnarled Carrot', 5, 'Dug up by something that wanted it more than you. It is now yours.'),
	junk('beet', 'Beetroot', 5, 'Stains everything it touches deep red, including the evidence.'),
	junk('wheat_sheaf', 'Wheat Sheaf', 6, 'Tied the old way, in a neat bundle. Scarecrows are very particular about their harvest.'),
	junk('jug', 'Cracked Jug', 9, 'Empty now. Its last owner would like a word about that.'),
	junk('coins', 'Pocketful of Coppers', 26, 'Loose change from a bandit who was not saving for anything.'),
	junk('glowberry', 'Glowberry', 18, 'A berry that lights up in the dark. Foragers pick them for night potions, and the pickers are very bright.', 'uncommon'),
	junk('horn_dark', 'Dark Horn', 62, 'Black as a closed door and cold to the touch. It hums when something awful is near.', 'uncommon'),
	junk('copper_ore', 'Copper Ore', 24, 'Green-streaked and heavy. The smith pays by the pound and asks no questions.', 'uncommon'),
	junk('ember_coal', 'Ember Coal', 30, 'Still warm, still thinking about being a fire. Smelters keep it for the stubborn jobs.', 'uncommon'),
	junk('geode', 'Geode', 88, 'Plain on the outside. Crack it open and the inside is a tiny, sparkling apology.', 'uncommon'),
	junk('obsidian', 'Obsidian Chip', 96, 'Black glass with an edge that never dulled. Handle like a rumour.', 'uncommon'),
	junk('dark_shard', 'Dark Shard', 150, 'A sliver of the Blight, grown hard. The dark inside it looks back.', 'uncommon'),
	junk(
		'dark_potion',
		'Murky Phial',
		125,
		'Somebody brewed this and then left in a hurry. The cork is the only thing holding the evening together.',
		'uncommon',
	),
	junk('fire_drop', 'Fire Drop', 380, 'A bead of flame that forgot to go out. It hisses if you stare at it.', 'rare'),
	junk('moon', 'Moonstone Sliver', 420, 'Holds a little of the night and gives it back on cloudy days.', 'rare'),
	junk('emerald_star', 'Emerald Star', 850, 'A green star the size of a thumbnail. Court wizards are not above stealing it.', 'rare'),
	junk('heart_gem', 'Heart Gem', 3200, 'A blue heart-shaped gem with a pulse. Treasure hunters report it is, in fact, beating.', 'epic'),
	junk('silver_ore', 'Silver Ore', 70, 'A pale, heavy lump with a bright vein. It rings when you drop it, which the neighbours dislike.', 'uncommon'),
	junk('gold_ore', 'Gold Ore', 260, 'Stone with ambitions. A little of it glitters, and a lot of it is stone.', 'rare'),
	junk('crystal', 'Raw Crystal', 520, 'A clear spike that hums faintly in a quiet room. Enchanters hear music in it.', 'rare'),

	// Ores and rough gems for the refined chains (crafting rework, IDL-358): tiers follow the look (grey plain stones, green banded stones, blue gems, purple and red top gems); the higher the tier the rarer it drops and the fewer come at once (`config/rocks.ts`)
	junk('flint', 'Flint', 9, 'A grey, sharp-edged stone that throws sparks. Every polisher keeps a pile of it, ground to grit.'),
	junk('iron_ore', 'Iron Nodule', 18, 'A rust-speckled lump, heavier than it looks. The smith smelts it with coal into something useful.'),
	junk('jasper', 'Striped Jasper', 55, 'Banded in brown, red and teal like a tiny cliff. Jewellers love the pattern.', 'uncommon'),
	junk('malachite', 'Raw Malachite', 60, 'Green rings inside green rings. Polished, it looks like a pond that agreed to sit still.', 'uncommon'),
	junk('turquoise', 'Raw Turquoise', 75, 'A sky-coloured stone veined with brown. Wearers say it keeps the weather off. It does not.', 'uncommon'),
	junk('lapis', 'Lapis Lazuli', 300, 'Deep blue with a dusting of gold. Painters grind it, jewellers cut it.', 'rare'),
	junk('garnet', 'Dark Garnet', 340, 'Red so dark it looks black until the light hits it. A good, serious stone.', 'rare'),
	junk('ruby', 'Rough Ruby', 1800, 'A cluster of red crystals still rough from the rock. Whoever cuts it well will not need to work again.', 'epic'),
	junk(
		'hourglass_sand',
		'Hourglass Sand',
		4000,
		'Fine gold grains that fall upward when nobody is looking. Where they come from is a secret nobody has found out yet; the clockmakers want it badly.',
		'epic',
	),
	junk('ichor', 'Ichor', 5000, 'Black-violet blood of the Blight that still moves a little. Enchanters say it remembers what an item could have been.', 'epic'),
	junk('war_medals', 'War Medal', 6000, 'Struck for the last battle and never handed out. Whoever holds fifty of them is owed a legend.', 'epic'),
	junk('sapphire', 'Rough Sapphire', 2100, 'Blue crystals on a grey bed. The rarest colour in the rock, and the rock knows it.', 'epic'),
	...SKILL_JUNK,
];
