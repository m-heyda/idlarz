import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BOSS_LOOT, ITEM_CATALOG, RESOURCES } from '../../src/catalog';
import { BUILDINGS } from '../../src/catalog/buildings';
import { LEGENDARY_LORE } from '../../src/catalog/items/lore';
import { BIOMES } from '../../src/config/biomes';
import { BIOME_RULES } from '../../src/config/biomeRules';
import { GLOSSARY_TABS, glossaryEntries, legendarySources } from '../../src/lib/glossary';
import { DEFAULT_WINDOW_POS, useWindowStore, WIN_IDS } from '../../src/stores/windowStore';

// IDL-432: the Glossary is generated from the catalogs, so nothing in them can be left out. (node has no CSS loader: the imports are made no-ops before the component loads.)
(require as unknown as { extensions: Record<string, () => void> }).extensions['.css'] = () => undefined;

const ids = (tab: Parameters<typeof glossaryEntries>[0]) => glossaryEntries(tab).map((e) => e.id);

test('the Glossary is a known window with a default position', () => {
	assert.ok(WIN_IDS.includes('glossary'));
	assert.ok(DEFAULT_WINDOW_POS.glossary);
	assert.deepEqual(
		GLOSSARY_TABS.map((t) => t.id),
		['resources', 'biomes', 'buildings', 'legendaries'],
	);
});

test('every resource, gems and Embers included, is listed with its source and use', () => {
	assert.deepEqual(ids('resources').sort(), Object.keys(RESOURCES).sort());
	for (const entry of glossaryEntries('resources')) {
		const labels = entry.lines.map((l) => l.label);
		assert.deepEqual(labels, ['What it is', 'Comes from', 'Used for'], entry.id);
		assert.ok(
			entry.lines.every((l) => l.text.length > 0),
			entry.id,
		);
	}
});

test('every biome of the map is listed with when it opens; the rebirth biomes say after how many rebirths', () => {
	assert.deepEqual(
		ids('biomes').sort(),
		Object.keys(BIOMES)
			.filter((b) => b !== 'castle' && b !== 'empty')
			.sort(),
	);
	for (const entry of glossaryEntries('biomes')) {
		const opens = entry.lines.find((l) => l.label === 'Opens')!.text;
		const rebirths = BIOME_RULES.unlockAfterRebirths[entry.id];
		assert.equal(opens, rebirths ? `after ${rebirths} rebirth${rebirths === 1 ? '' : 's'}` : 'from the start', entry.id);
	}
	const lava = glossaryEntries('biomes').find((e) => e.id === 'lava')!;
	assert.equal(lava.lines.find((l) => l.label === 'Opens')!.text, 'after 6 rebirths');
	assert.ok(
		lava.lines.some((l) => l.label === 'Boss'),
		'the Lava Fields name their boss',
	);
});

test('every building and Idol is listed with its kind and where it stands', () => {
	assert.deepEqual(ids('buildings').sort(), BUILDINGS.map((b) => b.id).sort());
	for (const entry of glossaryEntries('buildings'))
		assert.ok(entry.lines.some((l) => l.label === 'Kind') && entry.lines.some((l) => l.label === 'Stands on'), entry.id);
});

test('every enabled legendary is listed with a source and its lore; every boss unique names its boss', () => {
	// set pieces (S1-S3 drop legendary) are not legendaries of their own
	const live = Object.values(ITEM_CATALOG).filter((d) => d.rarity === 'legendary' && d.enabled !== false && !d.retired && !d.set);
	assert.deepEqual(ids('legendaries').sort(), live.map((d) => d.id).sort());
	for (const def of live) assert.ok(legendarySources(def).length > 0, `${def.id} has a source`);
	const entries = glossaryEntries('legendaries');
	for (const id of Object.keys(LEGENDARY_LORE)) {
		const entry = entries.find((e) => e.id === id);
		if (entry) assert.equal(entry.lore, LEGENDARY_LORE[id], `${id} shows its lore`);
	}
	for (const [biome, loot] of Object.entries(BOSS_LOOT))
		for (const unique of loot.uniques) {
			const from = entries.find((e) => e.id === unique)?.lines.find((l) => l.label === 'Comes from')?.text ?? '';
			assert.match(from, new RegExp(BIOMES[biome]?.label ?? biome), `${unique} names the ${biome} boss`);
		}
});

test('the window draws the first tab with a search field', () => {
	// a server render reads the store's initial state, so the open window is set there too
	const patch = { order: ['glossary' as const], positions: { ...DEFAULT_WINDOW_POS }, sizes: {} };
	useWindowStore.setState(patch);
	Object.assign(useWindowStore.getInitialState(), patch);
	// eslint-disable-next-line @typescript-eslint/no-require-imports
	const GlossaryWindow = require('../../src/components/game/GlossaryWindow').default;
	const out = renderToStaticMarkup(React.createElement(GlossaryWindow));
	assert.match(out, /Glossary/);
	assert.match(out, /aria-label="Search the glossary"/);
	for (const label of GLOSSARY_TABS.map((t) => t.label)) assert.match(out, new RegExp(label));
	assert.match(out, new RegExp(RESOURCES.gold.label));
	useWindowStore.setState({ order: [] });
	Object.assign(useWindowStore.getInitialState(), { order: [] });
});
