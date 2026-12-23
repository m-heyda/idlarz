import { BOSS_LOOT, ITEM_CATALOG, MONSTER_LEGENDARY_IDS, RESOURCES, formatStat, resourceRarity } from '@/catalog';
import { BUILDINGS, BUILDING_LORE, GENERAL_BIOME, buildingKindLabel } from '@/catalog/buildings';
import { idolDef } from '@/catalog/idols';
import { BIOMES } from '@/config/biomes';
import { BIOME_RULES } from '@/config/biomeRules';
import { MONSTERS, type MonsterDef } from '@/config/combatConfig';
import type { ItemDef } from '@/types/game';

/** One line of an entry: "Comes from ........ the farm". */
export interface GlossaryLine {
	label: string;
	text: string;
}

/** One entry of the Glossary: a name, what to draw beside it, its lines and, for some, a paragraph of story. */
export interface GlossaryEntry {
	id: string;
	name: string;
	/** What the picture is: a resource icon, an item icon or a building's art path */
	icon: { kind: 'resource' | 'item' | 'art'; key: string };
	/** A resource's tier colour (`resourceRarity`) or an item's rarity */
	tier?: string;
	lines: GlossaryLine[];
	lore?: string;
}

export type GlossaryTab = 'resources' | 'biomes' | 'buildings' | 'legendaries';

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const resourceLabel = (key: string) => (RESOURCES as Record<string, { label: string } | undefined>)[key]?.label ?? key;
const biomeLabel = (biome: string) => (biome === GENERAL_BIOME ? 'Any land' : (BIOMES[biome]?.label ?? biome));

/** The live boss of a biome (a retired stand-in never spawns). */
const bossOf = (biome: string): MonsterDef | undefined =>
	(Object.values(MONSTERS) as MonsterDef[]).find((m) => m.grade === 'boss' && !m.retired && m.spawn.biomes[0] === biome);

/** Every resource the game knows, gems and Embers included: what it is, where it comes from and what it is for (the catalog's own words). */
const resources = (): GlossaryEntry[] =>
	Object.entries(RESOURCES).map(([id, def]) => ({
		id,
		name: def.label,
		icon: { kind: 'resource', key: id },
		tier: resourceRarity(id),
		lines: [
			{ label: 'What it is', text: def.description },
			{ label: 'Comes from', text: def.source },
			{ label: 'Used for', text: def.usedFor },
		],
	}));

/** Every biome of the map but the castle and the empty ground: when it opens, how far out it lies, what its tiles make, its buildings and its boss. */
const biomes = (): GlossaryEntry[] =>
	Object.entries(BIOMES)
		.filter(([id]) => id !== 'castle' && id !== 'empty')
		.map(([id, info]) => {
			const rebirths = BIOME_RULES.unlockAfterRebirths[id];
			const distance = BIOME_RULES.minCastleDistance[id];
			const makes = Object.entries(info.resourceGeneration ?? {})
				.filter(([, amount]) => (amount ?? 0) > 0)
				.map(([key]) => resourceLabel(key));
			const buildings = BUILDINGS.filter((b) => b.biome === id).map((b) => b.label);
			const boss = bossOf(id);
			const lines: GlossaryLine[] = [
				{ label: 'Opens', text: rebirths ? `after ${plural(rebirths, 'rebirth')}` : 'from the start' },
				...(distance ? [{ label: 'Nearest to the castle', text: `${plural(distance, 'tile')} out` }] : []),
				...(makes.length ? [{ label: 'Its tiles make', text: makes.join(', ') }] : []),
				...(buildings.length ? [{ label: 'Buildings', text: buildings.join(', ') }] : []),
				...(boss ? [{ label: 'Boss', text: boss.label }] : []),
			];
			return { id, name: info.label, icon: { kind: 'art', key: '' }, lines: info.description ? [{ label: 'About', text: info.description }, ...lines] : lines };
		});

/** Every building and Idol: what kind it is, where it stands, what it makes or gives, and its few lines of story. */
const buildings = (): GlossaryEntry[] =>
	BUILDINGS.map((b) => {
		const idol = b.kind === 'idol' ? idolDef(b.id) : undefined;
		const gives = idol ? idol.effectText : b.effectText;
		return {
			id: b.id,
			name: b.label,
			icon: { kind: 'art', key: b.art },
			lines: [
				{ label: 'Kind', text: buildingKindLabel(b) },
				{ label: 'Stands on', text: biomeLabel(b.biome) },
				...(b.produces.length ? [{ label: 'Makes', text: b.produces.map(resourceLabel).join(', ') }] : []),
				...(gives ? [{ label: 'Each level gives', text: gives }] : []),
				{ label: 'About', text: b.blurb },
			],
			lore: BUILDING_LORE[b.id],
		};
	});

/** Where a legendary comes from: the boss that owns it (`BOSS_LOOT`), chests and rare monsters (`MONSTER_LEGENDARY_IDS`), or the crafting recipes (a craft-only item). */
export const legendarySources = (def: ItemDef): string[] => {
	const sources = Object.entries(BOSS_LOOT)
		.filter(([, loot]) => loot.uniques.includes(def.id))
		.map(([biome]) => `${bossOf(biome)?.label ?? 'The boss'} (${biomeLabel(biome)})`);
	if (MONSTER_LEGENDARY_IDS.includes(def.id)) sources.push('chests and rare monster drops');
	if (def.craftOnly) sources.push('crafting');
	return sources;
};

/** Every legendary in the game (enabled, not retired): its perks, where it drops and its story (`lore.ts`). The pieces of the special sets drop legendary too, but they are set pieces, not legendaries of their own, and stay out. */
const legendaries = (): GlossaryEntry[] =>
	Object.values(ITEM_CATALOG)
		.filter((d) => d.rarity === 'legendary' && d.enabled !== false && !d.retired && !d.set)
		.sort((a, b) => a.name.localeCompare(b.name))
		.map((d) => {
			const perks = Object.entries(d.perks ?? {}).map(([stat, value]) => formatStat(stat, value as number));
			const sources = legendarySources(d);
			return {
				id: d.id,
				name: d.name,
				icon: { kind: 'item', key: d.id },
				tier: 'legendary',
				lines: [
					...(perks.length ? [{ label: 'Perk', text: perks.join(', ') }] : []),
					...(sources.length ? [{ label: 'Comes from', text: capitalize(sources.join('; ')) }] : []),
					...(d.description ? [{ label: 'About', text: d.description }] : []),
				],
				lore: d.lore,
			};
		});

/**
 * The Glossary (IDL-432): a read-only reference of the game's resources, biomes, buildings and Idols, and legendaries, generated from the catalogs so it never goes stale. Nothing here is stored or sent; the
 * window (`GlossaryWindow`) only draws these entries. The monster half of the reference is the Bestiary.
 *
 * @category Architecture/Glossary
 */
export const glossaryEntries = (tab: GlossaryTab): GlossaryEntry[] =>
	tab === 'resources' ? resources() : tab === 'biomes' ? biomes() : tab === 'buildings' ? buildings() : legendaries();

/** The tabs in order, with their labels. */
export const GLOSSARY_TABS: readonly { id: GlossaryTab; label: string }[] = [
	{ id: 'resources', label: 'Resources' },
	{ id: 'biomes', label: 'Biomes' },
	{ id: 'buildings', label: 'Buildings' },
	{ id: 'legendaries', label: 'Legendaries' },
];
