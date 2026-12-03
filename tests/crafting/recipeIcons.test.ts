import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { RECIPES } from '../../src/catalog/recipes';
import { recipeIconUrl } from '../../src/components/game/hero/recipeUi';

test('every component recipe shows its own picture: none falls back to the glass vial, none shares one, and the file exists', () => {
	const seen = new Map<string, string>();
	for (const r of RECIPES.filter((x) => x.kind === 'component' && !x.legacy)) {
		const url = recipeIconUrl(r);
		assert.ok(existsSync(resolve(__dirname, '../../public', `.${url}`)), `${r.id}: ${url} is missing`);
		assert.equal(seen.get(url), undefined, `${r.id} and ${seen.get(url)} share ${url}`);
		seen.set(url, r.id);
	}
});
