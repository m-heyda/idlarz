import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PETS } from '../../src/catalog/pets';
import { achievementById } from '../../src/catalog/achievements';
import { usePetStore } from '../../src/stores/petStore';

// The Pets tab of the Hero window: deed pets are shown locked until earned, the special pet is for its owner only. (node has no CSS loader: the imports are made no-ops before the component loads.)
(require as unknown as { extensions: Record<string, () => void> }).extensions['.css'] = () => undefined;

/** A server render reads zustand's initial state, not the live one, so the test writes the patch to both */
const put = (owned: string[], active: string | null = owned[0] ?? null) => {
	usePetStore.setState({ owned, active });
	Object.assign(usePetStore.getInitialState(), { owned, active });
};

const DEED_PETS = PETS.filter((pet) => 'deed' in pet.unlock);

const draw = async () => {
	const { default: HeroPets } = await import('../../src/components/game/hero/HeroPets');
	return renderToStaticMarkup(React.createElement(HeroPets));
};

test('a player without any pet sees every deed pet locked with its deed and no trace of Yuki', async () => {
	put([]);
	const out = await draw();
	for (const pet of DEED_PETS) assert.ok(out.includes(pet.name), pet.name);
	assert.match(out, /Locked\./);
	assert.match(out, /data-owned="false"/);
	assert.doesNotMatch(out, /data-owned="true"/);
	assert.doesNotMatch(out, /Yuki/i);
	assert.doesNotMatch(out, /kaczkawu/i);
});

test('an owned pet is in colour with what it does and a Choose button; the chosen one says so', async () => {
	put(['dachshund', 'cat'], 'cat');
	const out = await draw();
	assert.match(out, /data-owned="true"/);
	assert.match(out, /breaks the rocks on the map/);
	assert.match(out, /Walking with you/);
	assert.match(out, />Choose</);
	put([]);
});

test('the account that owns Yuki sees her in colour with her name, besides the deed pets', async () => {
	put(['yuki']);
	const out = await draw();
	assert.match(out, /Yuki/);
	assert.match(out, /Cosmetic: she only keeps you company/);
	for (const pet of DEED_PETS) assert.ok(out.includes(pet.name), pet.name);
	put([]);
});

test('an owned id the build does not know draws nothing and does not break the tab', async () => {
	put(['not_a_pet']);
	const out = await draw();
	assert.doesNotMatch(out, /data-owned="true"/);
	put([]);
});

test('every deed pet names a real deed tier, has a sheet that exists and fits, and Yuki is account-only and cosmetic', () => {
	for (const pet of DEED_PETS) {
		assert.ok('deed' in pet.unlock && achievementById(pet.unlock.deed), `${pet.id} unlock deed exists`);
		assert.ok(pet.sheet && fs.existsSync(path.join(__dirname, '../../public', pet.sheet.src)), `${pet.id} sheet`);
		const { frameW, frameH, sheetW, sheetH, frames } = pet.sheet!;
		assert.ok(frameW * frames <= sheetW && frameH <= sheetH, `${pet.id} frames fit the sheet`);
		assert.ok(pet.automation, `${pet.id} has a chore`);
	}
	const yuki = PETS.find((pet) => pet.id === 'yuki')!;
	assert.deepEqual(yuki.unlock, { account: true });
	assert.equal(yuki.automation, undefined, 'Yuki is cosmetic only');
	assert.equal(new Set(PETS.map((p) => p.id)).size, PETS.length);
});
