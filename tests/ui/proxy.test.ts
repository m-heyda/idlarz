import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { NextRequest } from 'next/server';
import { config, proxy } from '../../src/proxy';

/** Runs `fn` with the Supabase variables set to `env` (undefined = unset) and puts the old values back. */
const withEnv = async (env: { url?: string; key?: string }, fn: () => Promise<void>): Promise<void> => {
	const old = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_ANON_KEY };
	const set = (name: string, value: string | undefined) => (value === undefined ? delete process.env[name] : (process.env[name] = value));
	set('SUPABASE_URL', env.url);
	set('SUPABASE_ANON_KEY', env.key);
	try {
		await fn();
	} finally {
		set('SUPABASE_URL', old.url);
		set('SUPABASE_ANON_KEY', old.key);
	}
};

test('the route guard lives in src/proxy.ts (the Next.js 16 name), not the deprecated middleware file', () => {
	assert.equal(fs.existsSync('src/proxy.ts'), true);
	assert.equal(fs.existsSync('src/middleware.ts'), false);
});

test('the proxy only runs on /play', () => {
	assert.deepEqual(config.matcher, ['/play', '/play/:path*']);
});

test('without Supabase variables the proxy lets the request through (the page shows "accounts unavailable")', async () => {
	await withEnv({}, async () => {
		const response = await proxy(new NextRequest('http://localhost:3000/play'));
		assert.equal(response.headers.get('location'), null);
		assert.equal(response.headers.get('x-middleware-next'), '1');
	});
});

test('a guest without a session cookie is sent to the login window and remembers the way back', async () => {
	await withEnv({ url: 'http://127.0.0.1:9', key: 'anon-test-key' }, async () => {
		const response = await proxy(new NextRequest('http://localhost:3000/play'));
		assert.equal(response.status, 307);
		assert.equal(response.headers.get('location'), 'http://localhost:3000/?login=1&next=%2Fplay');
	});
});
