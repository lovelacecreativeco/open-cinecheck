// The set-up guide and an AI assistant's address (opencinecheck.com/docs/settings/setup-guide, opencinecheck.com/docs/developers/mcp): questions become a list of
// changes, nothing changes until Apply, only what stays ticked is made, and a suggestion sent over MCP waits in the
// same place. Works without JavaScript.
import { expect, test } from '@playwright/test';
import { ADMIN, axe, install, ready, tickRights, uninstall } from './helpers';

test.describe.configure({ mode: 'serial' });

test('answers become changes to look over, and only the ticked ones are made', async ({ page, browser }) => {
	await ready(page);
	await uninstall(page, 'Waitlist').catch(() => {});
	await uninstall(page, 'Calendar').catch(() => {});
	await page.goto('/admin/settings');
	await page.getByRole('link', { name: 'Set-up guide' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Set-up guide' })).toBeVisible();
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		for (const width of [320, 1280]) {
			await page.setViewportSize({ width, height: 800 });
			await axe(page, `guide ${width} ${scheme}`);
			expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
		}
	}

	// Without JavaScript, start to finish.
	const plain = await browser.newContext({ javaScriptEnabled: false });
	const p = await plain.newPage();
	await p.goto('/admin/signin');
	await p.getByLabel('Email').fill(ADMIN.email);
	await p.getByLabel('Password').fill(ADMIN.password);
	await p.getByRole('button', { name: 'Sign in' }).click();
	await p.goto('/admin/settings/guide');
	await p.getByRole('button', { name: 'See what would change' }).click();
	await expect(p.getByText('Answer at least one question.')).toBeVisible();
	const how = p.getByRole('group', { name: 'How do people get their gear?' });
	await how.getByLabel('They book ahead').check();
	await how.getByLabel('They wait in line').check();
	await p.getByRole('button', { name: 'See what would change' }).click();
	await expect(p.getByRole('heading', { name: 'What your answers would change' })).toBeVisible();
	await axe(page, 'guide');
	// Nothing yet.
	await page.goto('/admin/settings/plugins?q=waitlist');
	await expect(page.getByRole('button', { name: 'Install Waitlist' })).toBeVisible();
	await p.getByRole('checkbox', { name: /Install Calendar/ }).uncheck();
	await p.getByRole('button', { name: 'Apply the ticked changes' }).click();
	await expect(p.getByText('1 change made.')).toBeVisible();
	await plain.close();
	await page.goto('/admin/settings/plugins?q=waitlist');
	await expect(page.getByRole('button', { name: 'Uninstall Waitlist' })).toBeVisible();
	await page.goto('/admin/settings/plugins?q=calendar');
	await expect(page.getByRole('button', { name: 'Install Calendar' })).toBeVisible();
	await uninstall(page, 'Waitlist');
});

test('an assistant looks things up and suggests a change, and a person decides', async ({ page, browser }) => {
	await ready(page);
	await install(page, 'API');
	await page.goto('/admin/p/api');
	await page.locator('form#make').getByLabel('Name', { exact: true }).fill('Assistant');
	await tickRights(page, ['Read the catalog', 'Suggest settings']);
	await page.getByRole('button', { name: 'Make the key' }).click();
	const key = await page.locator('#reveal-value').inputValue();
	await axe(page, 'API keys with an assistant');

	const outside = await browser.newContext();
	const send = async (body: object, headers: Record<string, string> = {}) => outside.request.post('/api/v1/mcp', { headers: { authorization: `Bearer ${key}`, accept: 'application/json, text/event-stream', ...headers }, data: { jsonrpc: '2.0', ...body } });
	const rpc = async (method: string, params: object = {}) => (await (await send({ id: 1, method, params })).json()).result;
	const tool = async (name: string, args: object = {}) => JSON.parse((await rpc('tools/call', { name, arguments: args })).content[0].text);
	expect((await outside.request.post('/api/v1/mcp', { data: {} })).status()).toBe(401);
	expect((await outside.request.get('/api/v1/mcp')).headers().allow).toBe('POST');
	expect((await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } })).protocolVersion).toBe('2025-11-25');
	const told = await send({ method: 'notifications/initialized' });
	expect(told.status()).toBe(202);
	expect(await told.text()).toBe('');
	const names = (await rpc('tools/list')).tools.map((t: { name: string }) => t.name);
	expect(names).toContain('suggest_setup');
	expect(names).not.toContain('create_booking');
	expect((await tool('get_me')).key.name).toBe('Assistant');
	expect((await tool('list_items', { limit: 1 })).data).toHaveLength(1);

	const made = await tool('suggest_setup', { summary: 'You said things are always out.', answers: { counter: ['wait'] } });
	expect(made.status).toBe('open');
	await page.goto(new URL(made.url).pathname);
	const card = page.locator('section, article, .card').filter({ has: page.getByRole('heading', { name: 'Suggested by Assistant (API key)' }) }).last();
	await expect(card).toContainText('You said things are always out.');
	await axe(page, 'a suggestion waiting');
	await card.getByRole('button', { name: 'Dismiss' }).click();
	await expect(page.getByText('Dismissed. Nothing was changed.')).toBeVisible();
	expect((await tool('get_setup_suggestion', { id: made.id })).status).toBe('dismissed');
	await outside.close();
	await uninstall(page, 'API');
});
