// Guest play in a real browser (IDL-408): no account and no sign-in, so it runs on its own (`npm run e2e -- guest`). The game is saved in this
// browser only (a fresh Playwright context starts a new guest every run). It checks the window behaviour the item-card QA pass looked at:
// the Esc order, a window's close button above the map overlay at the smallest supported width, and the single-tab lock after a reload.
import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

let page: Page;

test.beforeAll(async ({ browser }) => {
	page = await (await browser.newContext({ viewport: { width: 1240, height: 800 } })).newPage();
});

test.afterAll(async () => {
	await page.context().close();
});

/** Closes the windows that greet a game (daily bonus, then the tutorial and its hints a moment later) and returns once nothing new has shown for two seconds. */
const dismissGreeting = async () => {
	let quiet = 0;
	for (let i = 0; i < 40 && quiet < 4; i++) {
		const later = page.getByRole('button', { name: /^later$/i });
		// the tutorial's intro ("Skip tutorial") and its one-line hints later ("Skip")
		const skip = page.getByRole('button', { name: /^skip( tutorial)?$/i });
		if (await later.isVisible().catch(() => false)) {
			await later.click();
			quiet = 0;
		} else if (await skip.isVisible().catch(() => false)) {
			await skip.click();
			quiet = 0;
		} else quiet++;
		await page.waitForTimeout(500);
	}
};

const windowTitles = () => page.locator('.ds-winroot .ds-window-title').allInnerTexts();

test('a guest game starts from the hero picker', async () => {
	await page.goto('/guest');
	await page.getByPlaceholder(/character name/i).fill('E2eGuest');
	await page
		.getByRole('radio', { name: /warrior/i })
		.first()
		.click();
	await page.getByRole('button', { name: 'Start playing' }).click();
	await expect.poll(() => page.locator('.tile-owned').count(), { timeout: 60_000 }).toBeGreaterThan(0);
	await dismissGreeting();
});

test('one tab: a reload does not lock the game out of its own tab', async () => {
	await page.reload();
	await expect.poll(() => page.locator('.tile-owned').count(), { timeout: 60_000 }).toBeGreaterThan(0);
	await page.waitForTimeout(1000);
	await expect(page.getByText('Already open in another tab')).toHaveCount(0);
	await dismissGreeting();
});

test("a window's close button is above the map overview at 1240 px", async () => {
	await page.getByRole('button', { name: /^character, level/i }).click();
	const close = page.locator('.ds-winroot').first().getByRole('button', { name: /close/i });
	await expect(close).toBeVisible();
	// the element under the middle of the close button is the button itself, not the minimap or another overlay
	const onTop = await close.evaluate((el) => {
		const r = el.getBoundingClientRect();
		const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
		return !!hit && (hit === el || el.contains(hit));
	});
	expect(onTop, 'something covers the close button').toBe(true);
	await close.click();
	await expect(page.locator('.ds-winroot')).toHaveCount(0);
});

test('Esc closes the window on top first, then the one under it', async () => {
	await page.getByRole('button', { name: /^character, level/i }).click();
	await page.getByRole('button', { name: /changelog/i }).click();
	await expect.poll(async () => (await windowTitles()).length).toBe(2);
	await page.keyboard.press('Escape');
	await expect.poll(windowTitles).toEqual([expect.stringMatching(/hero/i)]);
	await page.keyboard.press('Escape');
	await expect(page.locator('.ds-winroot')).toHaveCount(0);
});
