import { test, expect, type Page } from '@playwright/test';
import { appCode, stepAt } from '../../src/lib/server/app-codes';
import { pdfText } from '../helpers/pdf-text';
import { axe, install, signIn } from './helpers';

test.describe.configure({ mode: 'serial' });

// The second step at sign-in: nobody has to until an administrator says so, it works without scripts, and the password
// alone opens nothing from then on.
const KIM = { name: 'Kim Counter', email: 'kim@example.org', password: 'kim counts the gear' };
let key = '', codes: string[] = [];
const code = (ahead = 0) => appCode(key, stepAt(new Date()) + ahead);
async function password(page: Page, who = KIM) {
	await page.goto('/admin/signin');
	await page.getByLabel('Email').fill(who.email);
	await page.getByLabel('Password').fill(who.password);
	await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

test('an administrator adds ready-made roles and says which one needs a second step', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/settings/roles');
	await axe(page, 'roles');
	await expect(page.getByRole('group', { name: 'Who needs one' }).getByRole('checkbox', { checked: true })).toHaveCount(0);
	// Open by itself only while there are no roles yet; other tests may have made one.
	const all = page.locator('details', { has: page.locator('> summary', { hasText: /^See them all/ }) });
	if (await all.getAttribute('open') === null) await all.locator('> summary').click();
	await page.getByText(/^Roles for other kinds of places/).click();
	await page.locator('#ready-counter').check();
	await page.getByRole('button', { name: 'Add the ticked roles' }).click();
	await expect(page.getByText('Added: Counter.')).toBeVisible();
	await page.getByRole('group', { name: 'Who needs one' }).getByLabel('Counter', { exact: true }).check();
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText(/^Saved\./)).toBeVisible();
	await expect(page.getByText(/needs a second step$/)).toBeVisible();

	await page.goto('/admin/settings/people');
	await page.getByText('Add someone').click();
	await page.locator('#sname').fill(KIM.name);
	await page.locator('#semail').fill(KIM.email);
	await page.locator('#spassword').fill(KIM.password);
	await page.locator('#srole').selectOption({ label: 'Counter' });
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.getByText('Added. Give them their password in person.')).toBeVisible();
});

test('without scripts: they set it up at the next sign-in, and nothing opens before', async ({ browser }) => {
	const at = await browser.newContext({ javaScriptEnabled: false }), page = await at.newPage();
	await password(page);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Set up a second step');
	for (const p of ['/admin', '/admin/bookings', '/admin/me']) {
		await page.goto(p);
		await expect(page).toHaveURL(/\/admin\/signin\?next=/);
	}
	expect((await page.request.post('/admin/signin/second?/goOn', { form: {}, headers: { origin: new URL(page.url()).origin }, maxRedirects: 0 })).status()).not.toBe(500);
	await page.goto('/admin/bookings');
	await expect(page).toHaveURL(/\/admin\/signin\?next=/);

	await page.goto('/admin/signin/second');
	await page.getByText('No camera? Type this key instead').click();
	key = (await page.locator('code.key').textContent())!.replace(/\s/g, '');
	await page.getByLabel('Code from the app').fill('123');
	await page.getByRole('button', { name: 'Turn it on' }).click();
	await expect(page.getByText(/That isn’t the code the app shows/)).toBeVisible();
	expect((await page.locator('code.key').textContent())!.replace(/\s/g, ''), 'the same key again').toBe(key);
	await page.getByLabel('Code from the app').fill(code());
	await page.getByRole('button', { name: 'Turn it on' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('You’re set');
	codes = await page.getByRole('list', { name: 'Backup codes' }).getByRole('listitem').allTextContents();
	expect(codes).toHaveLength(10);
	// On paper: a form of its own that opens the PDF, while they are still signing in. Nobody else gets one.
	const form = page.locator('form', { has: page.getByRole('button', { name: /^Print the codes/ }) }), origin = new URL(page.url()).origin;
	const body = { headers: { origin, 'content-type': 'application/x-www-form-urlencoded' }, data: new URLSearchParams(await form.locator('input').evaluateAll((all) => all.map((i) => [(i as HTMLInputElement).name, (i as HTMLInputElement).value]))).toString() };
	const to = (await form.getAttribute('action'))!, sheet = await page.request.post(to, body);
	expect([sheet.status(), sheet.headers()['content-type']]).toEqual([200, 'application/pdf']);
	const words = (await pdfText(await sheet.body())).flat().join(' ');
	for (const w of [KIM.name, ...codes]) expect(words).toContain(w);
	const stranger = await browser.newContext();
	expect((await stranger.request.post(origin + to, body)).status()).toBe(401);
	await stranger.close();
	await page.getByRole('button', { name: 'I kept them, go on' }).click();
	await expect(page).toHaveURL(/\/admin$/);
	await at.close();
});

test('from then on: a wrong code, the app’s code, a backup code, and where they were going', async ({ page }) => {
	await page.goto('/admin/bookings');
	await page.getByLabel('Email').fill(KIM.email);
	await page.getByLabel('Password').fill(KIM.password);
	await page.getByRole('button', { name: 'Sign in', exact: true }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Second step');
	await axe(page, 'second step');
	await page.getByLabel('Code from your app').fill('WRONG-CODES');
	await page.getByRole('button', { name: 'Go on' }).click();
	await expect(page.getByText(/That code isn’t right/)).toBeVisible();
	await page.getByLabel('Code from your app').fill(code(1));
	await page.getByRole('button', { name: 'Go on' }).click();
	await expect(page).toHaveURL(/\/admin\/bookings$/);
	await page.goto('/admin/me');
	await axe(page, 'your account');
	await page.getByRole('main').getByRole('button', { name: 'Sign out', exact: true }).click();

	await password(page);
	await page.getByLabel('Code from your app').fill(codes[0].toLowerCase());
	await page.getByRole('button', { name: 'Go on' }).click();
	await expect(page).toHaveURL(/\/admin$/);
	await page.goto('/admin/me');
	await expect(page.getByText('9 left')).toBeVisible();
});

test('a passkey: made on Your account, then in with one press and no password', async ({ page }) => {
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('WebAuthn.enable');
	const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
		options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true }
	});
	await password(page);
	await page.getByLabel('Code from your app').fill(codes[1]);
	await page.getByRole('button', { name: 'Go on' }).click();
	await expect(page).toHaveURL(/\/admin$/);
	await page.goto('/admin/me');
	await page.getByText('Add a passkey', { exact: true }).click();
	await page.getByLabel('What to call it').fill('Kim’s laptop');
	await page.getByRole('button', { name: 'Make a passkey' }).click();
	await expect(page.getByText('Your passkey is added.')).toBeVisible();
	await expect(page.getByText('Kim’s laptop', { exact: true })).toBeVisible();
	// An app they have already can move to another phone: their role needs one, so it can't be removed first.
	await page.getByText('Move the app to a new phone', { exact: true }).click();
	await expect(page.getByRole('button', { name: 'Move it here' })).toBeVisible();
	await page.getByRole('main').getByRole('button', { name: 'Sign out', exact: true }).click();

	await page.goto('/admin/signin');
	await axe(page, 'sign-in with a passkey');
	await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
	await expect(page).toHaveURL(/\/admin$/);
	await page.goto('/admin/me');
	await expect(page.getByText(KIM.email)).toBeVisible();
	await page.getByRole('main').getByRole('button', { name: 'Sign out', exact: true }).click();

	// And in place of the code, after the password.
	await password(page);
	await page.getByRole('button', { name: 'Use your passkey' }).click();
	await expect(page).toHaveURL(/\/admin$/);
	await page.goto('/admin/me');
	await page.getByRole('main').getByRole('button', { name: 'Sign out', exact: true }).click();
	// A device that can't tell who it is says so, and nobody gets in.
	await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
	await page.goto('/admin/signin');
	await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
	await expect(page.getByText(/No passkey was used/)).toBeVisible();
});

test('a screen locked as a kiosk asks for the second step too', async ({ browser, page: boss }) => {
	await signIn(boss);
	await install(boss, 'Counter screen').catch(() => {});
	const at = await browser.newContext(), page = await at.newPage();
	await password(page);
	await page.getByLabel('Code from your app').fill(codes[2]);
	await page.getByRole('button', { name: 'Go on' }).click();
	await expect(page).toHaveURL(/\/admin$/);
	const origin = new URL(page.url()).origin;
	await page.request.post('/admin/kiosk?/lock', { form: { page: '/admin/p/counter-screen/screen' }, headers: { origin }, maxRedirects: 0 });
	await page.goto('/admin/kiosk');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Unlock this screen');
	await page.getByLabel('Password').fill(KIM.password);
	await page.getByLabel('Code from your app').fill('NOTACODE');
	await page.getByRole('button', { name: 'Unlock', exact: true }).click();
	await expect(page.getByText(/That code isn’t right/)).toBeVisible();
	await page.goto('/admin/me');
	await expect(page.getByText(KIM.email)).toHaveCount(0);
	await page.goto('/admin/kiosk');
	await page.getByLabel('Password').fill(KIM.password);
	await page.getByLabel('Code from your app').fill(codes[3]);
	await page.getByRole('button', { name: 'Unlock', exact: true }).click();
	await page.goto('/admin/me');
	await expect(page.getByText(KIM.email)).toBeVisible();
	await at.close();
});

test('a lost phone: an administrator takes it away, and nobody is asked once the switch is off', async ({ browser, page }) => {
	await signIn(page);
	await page.goto('/admin/settings/people');
	await expect(page.getByText(/kim@example\.org.*second step on/)).toBeVisible();
	await page.getByText(`Change ${KIM.name}’s password, role or devices, or remove them`).click();
	await page.getByLabel('Yes, take it away').check();
	await page.getByRole('button', { name: `Take away ${KIM.name}’s second step` }).click();
	await expect(page.getByText('Taken away, and they are signed out everywhere.')).toBeVisible();
	const at = await browser.newContext(), kim = await at.newPage();
	await password(kim);
	await expect(kim.getByRole('heading', { level: 1 })).toHaveText('Set up a second step');

	await page.goto('/admin/settings/roles');
	await page.getByRole('group', { name: 'Who needs one' }).getByLabel('Counter', { exact: true }).uncheck();
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText(/^Saved\./)).toBeVisible();
	await password(kim);
	await expect(kim).toHaveURL(/\/admin$/);
	await at.close();
});
