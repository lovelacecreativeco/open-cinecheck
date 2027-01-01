// Takes the pictures in docs/assets/screenshots/ (the README, docs/USAGE.md and docs/guides). Not a test.
// Usage: npm run build, then: node scripts/capture-docs-screenshots.ts
//   ONLY=02-today,08-scan-out   just those, and what stands on the way to them
//   SHOTS_DIR=some/folder       somewhere else than docs/assets/screenshots
// It starts four servers of its own on free ports, each on a new database in a temporary folder: a made-up rental house
// (scripts/seed-rental.mjs), a made-up school (seed-demo.mjs, seed-plugins.mjs), one nobody has set up and a demo server. It follows the
// steps the guides describe, so a step that no longer works stops here. Then it stops the servers and deletes the folder.
// Each picture is made four times: light and dark, in a 1440 x 900 window and at a phone's 390 x 844 (<name>-dark,
// <name>-phone, <name>-phone-dark), so a guide can show the one that suits the reader. A staff page is saved without the
// menu beside it and the empty part below it. Phone pictures are twice as sharp, as on a phone. The numbered dots are drawn
// on the page just before the picture and match the numbers in the guide; one that would cover a word is moved along the
// edge of its part, and when there is no room the run fails. The made-up servers run in a time zone where it is morning,
// and their address is shown as gear.example.org. With ImageMagick (magick) there, pictures are cut to 256 colors.
import Database from 'better-sqlite3';
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page } from '@playwright/test';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { drawPdf } from './draw-pdf.ts';

const run = promisify(execFile);
const OUT = resolve(process.env.SHOTS_DIR || 'docs/assets/screenshots');
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
// The made-up accounts' password, as the seed scripts set it.
const PASSWORD = 'correct horse battery';
/** A zone where it is now about ten in the morning, so a rental made "now" is made during the day and the room is open. */
const ZONE = ['Pacific/Honolulu', 'America/Los_Angeles', 'America/New_York', 'America/Sao_Paulo', 'Europe/London', 'Europe/Athens', 'Asia/Dubai', 'Asia/Dhaka', 'Asia/Shanghai', 'Asia/Tokyo', 'Australia/Brisbane', 'Pacific/Auckland']
	.map((zone) => ({ zone, off: Math.abs(Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(new Date())) - 10) }))
	.sort((a, b) => a.off - b.off)[0].zone;
const DESKTOP: BrowserContextOptions = { viewport: { width: 1440, height: 900 }, colorScheme: 'light', reducedMotion: 'reduce', timezoneId: ZONE };
const PHONE = { width: 390, height: 844 };

if (!existsSync('build/index.js')) throw new Error('There is no build. Run "npm run build" first.');
mkdirSync(OUT, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'cinecheck-shots-'));
const servers: ChildProcess[] = [];
const made: string[] = [];
/** Parts a picture should point at and that weren't there. The run goes on, so one look shows them all, and then fails. */
const missing: string[] = [];

/** A port nothing listens on. */
function freePort(): Promise<number> {
	return new Promise((done, fail) => {
		const s = createServer();
		s.once('error', fail);
		s.listen(0, '127.0.0.1', () => {
			const { port } = s.address() as { port: number };
			s.close(() => done(port));
		});
	});
}

/** Starts the build on a new, empty database; its address. Only what the server needs is passed on, never your own settings. */
async function serve(name: string, more: Record<string, string> = {}): Promise<string> {
	const port = await freePort();
	const url = `http://localhost:${port}`;
	const { PATH, Path, SystemRoot, HOME } = process.env;
	const env = { PATH: PATH ?? Path, SystemRoot, HOME, PORT: String(port), ORIGIN: url, DATABASE_PATH: join(work, name, 'app.db'), SECRET_KEY: 'made-up-key-for-the-pictures', BODY_SIZE_LIMIT: '25M', TZ: ZONE, ...more };
	mkdirSync(join(work, name));
	servers.push(spawn(process.execPath, ['start.mjs'], { env: env as unknown as NodeJS.ProcessEnv, stdio: 'ignore' }));
	for (let i = 0; i < 100; i++) {
		if (await fetch(`${url}/healthz`).then((r) => r.ok, () => false)) return url;
		await new Promise((r) => setTimeout(r, 150));
	}
	throw new Error(`The ${name} server didn't start.`);
}

/** Runs the seed scripts. They fill in the setup page with a browser of their own, which has to be in the same zone. */
async function seed(url: string, ...scripts: string[]): Promise<void> {
	const zoned = join(work, 'zoned.mjs');
	writeFileSync(zoned, `import { chromium } from ${JSON.stringify(import.meta.resolve('@playwright/test'))};
const launch = chromium.launch.bind(chromium);
chromium.launch = async (...a) => { const b = await launch(...a), page = b.newPage.bind(b); b.newPage = (o) => page({ timezoneId: ${JSON.stringify(ZONE)}, ...o }); return b; };`);
	for (const s of scripts) await run(process.execPath, ['--import', pathToFileURL(zoned).href, join('scripts', s), url], { maxBuffer: 1 << 24, env: { ...process.env, TZ: ZONE } });
}

/**
 * A month of checkouts that came back, so the dashboard's charts have something to draw. Written straight into the made-up
 * school's database, since nobody can check gear out last week through the app.
 */
function addPastCheckouts(name: string): void {
	const db = new Database(join(work, name, 'app.db'));
	const models = db.prepare("SELECT m.id, min(i.id) AS item FROM models m JOIN items i ON i.model_id = m.id AND i.status = 'in_service' WHERE m.tracking <> 'bulk' GROUP BY m.id ORDER BY m.id").all() as Array<{ id: number; item: number }>;
	const people = db.prepare('SELECT id FROM borrowers ORDER BY id').all() as Array<{ id: number }>;
	const booking = db.prepare("INSERT INTO bookings (borrower_id, pickup_at, return_at, status, created_at) VALUES (?, ?, ?, 'returned', ?)");
	const line = db.prepare('INSERT INTO booking_lines (booking_id, model_id, qty) VALUES (?, ?, 1)');
	const move = db.prepare("INSERT INTO assignments (booking_id, line_id, item_id, out_at, in_at, in_how) VALUES (?, ?, ?, ?, ?, 'scan')");
	db.transaction(() => {
		for (let ago = 29, n = 0; ago > 1; ago--) {
			const day = new Date(Date.now() - ago * 86_400_000);
			if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
			const out = day.toISOString(), back = new Date(day.getTime() + 86_400_000).toISOString();
			for (let i = 0; i < 1 + ((ago * 7) % 5); i++, n++) {
				// Cameras go out more often than the rest: the list of most borrowed gear isn't flat.
				const m = models[(n * n) % Math.min(models.length, 9)];
				const id = booking.run(people[n % people.length].id, out, back, out).lastInsertRowid;
				move.run(id, line.run(id, m.id).lastInsertRowid, m.item, out, back);
			}
		}
	})();
	db.close();
}

interface Box { x: number; y: number; width: number; height: number }
interface How {
	/** Get numbered dots, in this order. */
	marks?: Locator[];
	/** Gets a line around it, where a number would read as the app's own count. */
	ring?: Locator;
	/** Is scrolled to the top of the window. */
	top?: Locator;
	/** The picture starts just above it, */
	from?: Locator;
	/** and ends just under this. */
	until?: Locator;
	/** Keeps the menu in it (desktop). */
	whole?: boolean;
}

/** What to keep of the window: the part with something on it, ending between two lines of words, never through one. */
async function frame(page: Page, whole: boolean, from = 0, until = 1e6): Promise<Box & { cuts: string }> {
	return await page.evaluate(({ whole, from, until }) => {
		const main = document.querySelector('main'), phone = innerWidth < 1000, edge = phone ? 20 : 48;
		const left = main?.getBoundingClientRect().left ?? 0;
		whole ||= !main || (!phone && left < 100 && !from);
		const seen = (r: DOMRect) => r.width > 1 && r.height > 1 && r.top < innerHeight && r.bottom > 0;
		// Words, pictures and boxes to fill in: an empty part can reach to the foot of the window, and so can a closed fold's.
		const shown = [...(whole ? document.body : main!).querySelectorAll('*')].filter((e) => e.checkVisibility() && (whole || !e.closest('footer')) && (e.matches('input, select, textarea, button, .btn, img, svg') || (!e.childElementCount && e.textContent?.trim())));
		const parts = [...shown, ...document.querySelectorAll('[data-shot-mark]')].map((e) => e.getBoundingClientRect()).filter(seen);
		const x = whole || phone ? 0 : Math.max(0, left), bar = phone ? 62 : 0, y = from ? Math.max(from, bar) : (whole ? 0 : phone ? (scrollY ? bar : 0) : Math.max(0, Math.min(...parts.map((r) => r.top)) - edge));
		let end = Math.min(innerHeight, until, whole && !phone ? innerHeight : Math.max(...parts.map((r) => r.bottom)) + edge);
		// Not through a line of words, if there is a gap a little higher up.
		const words: Array<{ r: DOMRect; says: string }> = [];
		for (const e of shown) if (e.matches('input, select, textarea')) words.push({ r: e.getBoundingClientRect(), says: (e as HTMLInputElement).name });
		const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
		for (let t = walk.nextNode(); t; t = walk.nextNode()) {
			if (!t.textContent!.trim() || !t.parentElement!.checkVisibility() || t.parentElement!.closest('option, script, style, .visually-hidden, [data-shot-mark]')) continue;
			const range = document.createRange();
			range.selectNodeContents(t);
			// A line cut off with an ellipsis has more under it that doesn't show.
			const foot = t.parentElement!.getBoundingClientRect().bottom, inline = getComputedStyle(t.parentElement!).display === 'inline';
			for (const r of range.getClientRects()) if (inline || r.top < foot - 2) words.push({ r, says: t.textContent!.trim().slice(0, 40) });
		}
		const cut = (y: number, near: number) => words.find(({ r }) => r.width > 1 && r.right > x && r.top < y + near && r.bottom > y - near);
		for (let y = end; y > end - 120; y--) {
			if (cut(y, 3)) continue;
			end = y;
			break;
		}
		return { cuts: cut(end, 0)?.says ?? '', x, y, width: whole || phone ? innerWidth : Math.min(innerWidth, Math.max(...parts.map((r) => r.right)) + edge) - x, height: end - y };
	}, { whole, from, until });
}

/** Draws a numbered dot on the edge of a part of the page, where it covers no words. False when there is no such place. */
function dot(el: Element, n: number): boolean {
	const SIZE = 26, words: DOMRect[] = [];
	const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	const own: DOMRect[] = [];
	for (let t = walk.nextNode(); t; t = walk.nextNode()) {
		if (!t.textContent!.trim() || !t.parentElement!.checkVisibility() || t.parentElement!.closest('option, script, style, .visually-hidden, [data-shot-mark]')) continue;
		const range = document.createRange();
		range.selectNodeContents(t);
		for (const r of range.getClientRects()) {
			words.push(r);
			if (el.contains(t)) own.push(r);
		}
	}
	for (const e of document.querySelectorAll<HTMLInputElement>('input, select, textarea')) {
		if (!e.checkVisibility() || !(e.value || e.placeholder)) continue;
		const r = e.getBoundingClientRect(), pad = parseFloat(getComputedStyle(e).paddingLeft) || 0;
		words.push(new DOMRect(r.left + pad, r.top + 8, Math.min(r.width - pad, 9 * (e.value || e.placeholder).length), r.height - 16));
	}
	for (const e of document.querySelectorAll('svg, img')) if (e.checkVisibility() && !el.matches('img, svg')) words.push(e.getBoundingClientRect());
	const others = [...document.querySelectorAll('[data-shot-mark]')].map((d) => d.getBoundingClientRect());
	const framed = el.matches('button, .btn, input, select, textarea, [data-result]');
	const b = framed || !own.length ? el.getBoundingClientRect() : new DOMRect(Math.min(...own.map((r) => r.left)), Math.min(...own.map((r) => r.top)), Math.max(...own.map((r) => r.right)) - Math.min(...own.map((r) => r.left)), Math.max(...own.map((r) => r.bottom)) - Math.min(...own.map((r) => r.top)));
	// Where it would stand if there were room: a box's left edge, a button's corner, before the first word.
	const middle = b.top + b.height / 2, box = el.matches('input, select, textarea');
	const best = box ? [b.left, middle] : framed ? [b.left, b.top] : [b.left - 18, middle];
	// Else after the last word, or inside the box at its end; else the nearest place along its edge.
	const second = box ? [b.right - 20, middle] : framed ? [b.right, b.top] : [b.right + 18, middle];
	const spots: number[][] = [];
	for (const out of framed ? [0, 6, 16] : [17]) {
		for (let x = b.left - out; x <= b.right + out; x += 3) spots.push([x, b.top - out], [x, b.bottom + out]);
		for (let y = b.top - out; y <= b.bottom + out; y += 3) spots.push([b.left - out, y], [b.right + out, y]);
	}
	const far = (r: DOMRect, x: number, y: number) => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top + 2 - y, 0, y - r.bottom + 2));
	const free = ([x, y]: number[]) => x >= SIZE / 2 + 2 && x <= innerWidth - SIZE / 2 - 2 && y >= SIZE / 2 + 2 && words.every((r) => far(r, x, y) >= SIZE / 2 + 1) && others.every((r) => Math.hypot(r.left + SIZE / 2 - x, r.top + SIZE / 2 - y) >= SIZE + 16);
	// A fold's arrow stands before its words, drawn by the style sheet: the number goes after them.
	const spot = (el.closest('summary') ? [second, best] : [best, second]).find(free) ?? spots.filter(free).sort((p, q) => Math.hypot(p[0] - best[0], p[1] - best[1]) - Math.hypot(q[0] - best[0], q[1] - best[1]))[0];
	if (!spot) return false;
	const d = document.createElement('span');
	d.textContent = String(n);
	d.dataset.shotMark = '';
	Object.assign(d.style, {
		position: 'absolute', zIndex: '9999', width: `${SIZE}px`, height: `${SIZE}px`, borderRadius: '50%', background: '#b3261e', color: '#fff',
		font: '700 14px/26px system-ui, sans-serif', textAlign: 'center', boxShadow: '0 0 0 2px #fff', left: `${spot[0] + scrollX - SIZE / 2}px`, top: `${spot[1] + scrollY - SIZE / 2}px`
	});
	document.body.append(d);
	return true;
}

/** The picture of what is on screen now, once it has settled. The window grows until every dot is in it. */
async function snap(page: Page, name: string, { marks = [], ring, top, from, until, whole = false }: How = {}): Promise<Buffer> {
	const size = page.viewportSize()!, phone = size.width === PHONE.width;
	await page.waitForLoadState('networkidle');
	await page.evaluate(() => document.fonts.ready);
	await page.mouse.move(0, 0); // Nothing looks hovered.
	for (const [i, m] of marks.entries()) if (!(await m.first().waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false))) missing.push(`${name}: ${i + 1}, ${m}`);
	const there = [];
	for (const m of marks) there.push((await m.first().isVisible()) ? m.first() : null);
	// Clear of the bar that stays at the top.
	if (top) await top.first().evaluate((el, bar) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - bar), phone ? 72 : 62);
	else await page.evaluate(() => window.scrollTo(0, 0));
	{
		const ends = await Promise.all([...there, until?.first()].map(async (m) => { const b = await m?.boundingBox(); return b ? Math.min(b.y + b.height, b.y + 400) + 60 : 0; }));
		await page.setViewportSize({ width: size.width, height: Math.round(Math.min(1500, Math.max(size.height, ...ends))) });
	}
	await page.evaluate(() => {
		(document.activeElement as HTMLElement | null)?.blur();
		// This computer's address, in words and in boxes, as a real one would read.
		const real = (s: string) => s.replace(/http:\/\/localhost:\d+/g, 'https://gear.example.org');
		const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
		for (let t = walk.nextNode(); t; t = walk.nextNode()) if (t.nodeValue!.includes('localhost')) t.nodeValue = real(t.nodeValue!);
		for (const e of document.querySelectorAll('input')) if (e.value.includes('localhost')) e.value = real(e.value);
	});
	for (const [i, m] of there.entries()) if (m && !(await m.evaluate(dot, i + 1))) missing.push(`${name}: no room for ${i + 1} beside its words`);
	if (ring) await ring.first().evaluate((el) => {
		const b = el.getBoundingClientRect(), line = document.createElement('div');
		line.dataset.shotMark = '';
		Object.assign(line.style, { position: 'fixed', zIndex: '9999', pointerEvents: 'none', boxSizing: 'border-box', border: '3px solid #b3261e', borderRadius: '10px', left: `${b.x - 3}px`, top: `${b.y - 3}px`, width: `${b.width + 6}px`, height: `${b.height + 6}px` });
		document.body.append(line);
	});
	const above = await from?.first().boundingBox(), end = await until?.first().boundingBox();
	const { cuts, ...box } = await frame(page, whole, above ? Math.max(1, above.y - 14) : undefined, end ? end.y + end.height + 14 : undefined);
	if (cuts) missing.push(`${name}: it ends through the words "${cuts}"`);
	// A thin line around it: a white page on a white guide has no edge of its own.
	await page.evaluate((b) => {
		const line = document.createElement('div');
		line.dataset.shotMark = '';
		Object.assign(line.style, { position: 'fixed', zIndex: '9998', pointerEvents: 'none', boxSizing: 'border-box', border: '1px solid rgb(127 127 127 / .45)', left: `${b.x}px`, top: `${b.y}px`, width: `${b.width}px`, height: `${b.height}px` });
		document.body.append(line);
	}, box);
	let png: Buffer;
	if (phone) {
		const cdp = await page.context().newCDPSession(page);
		const at = await page.evaluate(() => [scrollX, scrollY]);
		png = Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...box, x: box.x + at[0], y: box.y + at[1], scale: 2 } })).data, 'base64');
		await cdp.detach();
	} else png = await page.screenshot({ clip: box });
	await page.setViewportSize(size);
	await page.evaluate(() => document.querySelectorAll('[data-shot-mark]').forEach((d) => d.remove()));
	return png;
}

async function save(name: string, png: Buffer): Promise<void> {
	const file = join(OUT, `${name}.png`);
	writeFileSync(file, png);
	await run('magick', [file, '+dither', '-colors', '256', '-strip', `PNG8:${file}`]).catch(() => {}); // Without ImageMagick: every color, a bigger file.
	made.push(name);
	console.log('took', name);
}

/** One size of a picture, in light and in dark. */
async function lightAndDark(page: Page, name: string, how: How): Promise<void> {
	await save(name, await snap(page, name, how));
	await page.emulateMedia({ colorScheme: 'dark' });
	await save(`${name}-dark`, await snap(page, `${name}-dark`, how));
	await page.emulateMedia({ colorScheme: 'light' });
}

/**
 * The first page of a real PDF this server makes, lying on a desk: the paper is white whatever the reader's theme, the desk
 * is light or dark. An empty part of the page is cut away, and on a phone the paper's margins too, so its words are larger.
 */
async function takePaper(page: Page, name: string, address: string): Promise<void> {
	if (ONLY && !ONLY.has(name)) return;
	const answer = await page.request.get(address);
	const pdf = await answer.body();
	if (!answer.ok() || !pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error(`${address} is no PDF: it answered ${answer.status()}`);
	const paper = (await drawPdf(pdf, 1700)).toString('base64');
	const desk = await (await page.context().browser()!.newContext({ viewport: { width: 1000, height: 900 }, deviceScaleFactor: 2 })).newPage();
	for (const [end, width, edge] of [['', 860, 0], ['-phone', 390, 100]] as const) for (const scheme of ['light', 'dark']) {
		const back = scheme === 'dark' ? '#22262e' : '#dfe3e9', pad = width > 500 ? 28 : 10;
		await desk.setContent(`<style>body{margin:0}main{width:${width}px;box-sizing:border-box;padding:${pad}px;background:${back}}canvas{display:block;width:100%;box-shadow:0 1px 3px rgb(0 0 0/.3),0 6px 18px rgb(0 0 0/.18)}</style><main><canvas></canvas></main>`);
		await desk.evaluate(async ({ paper, edge }) => {
			const img = new Image();
			img.src = `data:image/png;base64,${paper}`;
			await img.decode();
			const c = document.querySelector('canvas')!, g = c.getContext('2d', { willReadFrequently: true })!;
			c.width = img.width; c.height = img.height;
			g.drawImage(img, 0, 0);
			const px = g.getImageData(0, 0, img.width, img.height).data;
			const inked = Array.from({ length: img.height }, (_, y) => { for (let x = 0; x < img.width; x += 2) if (px[(y * img.width + x) * 4 + 1] < 235) return true; return false; });
			// The longest empty part: past an eighth of the page the paper ends there, without its foot.
			let from = 0, best = 0, end = img.height;
			for (let y = 0; y <= img.height; y++) if (inked[y] || y === img.height) { if (from && y - from > best && y - from > img.height / 8) { best = y - from; end = from + 70; } from = y + 1; }
			const top = edge ? Math.max(0, inked.indexOf(true) - 40) : 0;
			c.width = img.width - 2 * edge; c.height = end - top;
			g.fillStyle = '#fff';
			g.fillRect(0, 0, c.width, c.height);
			g.drawImage(img, -edge, -top);
		}, { paper, edge });
		await save(`${name}${end}${scheme === 'dark' ? '-dark' : ''}`, await desk.locator('main').screenshot());
	}
	await desk.context().close();
}

/** The page as it is now, all four ways. `phone` is what differs on a phone. */
async function take(page: Page, name: string, how: How & { phone?: How } = {}): Promise<void> {
	if (ONLY && !ONLY.has(name)) return;
	const { phone, ...desktop } = how, size = page.viewportSize()!;
	await lightAndDark(page, name, desktop);
	await page.setViewportSize(PHONE);
	await lightAndDark(page, `${name}-phone`, { ...desktop, ...phone });
	await page.setViewportSize(size);
}

/** Signs in, as far as `to`: the first page after it, or the page that asks for a second step. */
async function signIn(browser: Browser, base: string, email: string, options = DESKTOP, to = (path: string) => !path.startsWith('/admin/signin')): Promise<Page> {
	const page = await (await browser.newContext({ ...options, baseURL: base })).newPage();
	page.setDefaultTimeout(8000);
	await page.goto('/admin/signin');
	await page.getByLabel('Email').fill(email);
	await page.getByLabel('Password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await page.waitForURL((u) => to(u.pathname));
	return page;
}

async function visitor(browser: Browser, base: string, options = DESKTOP): Promise<Page> {
	const page = await (await browser.newContext({ ...options, baseURL: base })).newPage();
	page.setDefaultTimeout(8000);
	return page;
}

/** The label codes of a model's items, read off the Items list. */
async function codesOf(page: Page, model: string): Promise<string[]> {
	const html = await (await page.request.get(`/admin/items?q=${encodeURIComponent(model)}`)).text();
	return html.split('<tr').filter((r) => r.includes(model) && r.includes('In service')).map((r) => /class="code"[^>]*>([0-9A-Z]{6})</.exec(r)?.[1]).filter((c) => c !== undefined);
}

/** Scans the labels one after another until the page answers `want`; the code that did. */
async function scanUntil(page: Page, url: string, label: string, codes: string[], want: 'ok' | 'refused'): Promise<string> {
	for (const code of codes) {
		await page.goto(url);
		await page.getByLabel(label).fill(code);
		await page.getByLabel(label).press('Enter');
		const answer = page.locator('[data-result]').first();
		await answer.waitFor();
		if (((await answer.getAttribute('data-result')) === 'ok') === (want === 'ok')) return code;
	}
	throw new Error(`No label answered "${want}" at ${url}.`);
}

/** A Tuesday at least four days ahead, and the day two days later: inside the samples' opening hours. */
function dates(): { from: string; to: string } {
	const d = new Date(Date.now() + 4 * 86_400_000);
	while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1);
	const from = d.toISOString().slice(0, 10);
	d.setUTCDate(d.getUTCDate() + 2);
	return { from, to: d.toISOString().slice(0, 10) };
}

async function install(page: Page, ...names: string[]): Promise<void> {
	for (const name of names) {
		await page.goto('/admin/settings/plugins');
		const button = page.getByRole('button', { name: `Install ${name}`, exact: true });
		if (!(await button.count())) continue; // The seed installed it.
		await button.click();
		await page.getByText(`${name} is installed.`).first().waitFor();
	}
}

/** Picks someone by name, whatever follows it in the list (their class or company). */
async function pick(box: Locator, name: string): Promise<void> {
	await box.selectOption(await box.locator('option', { hasText: name }).first().getAttribute('value'));
}

/** A fold with this title, opened if it is closed. */
async function unfold(page: Page, title: string): Promise<void> {
	const fold = page.locator('details', { has: page.locator(':scope > summary', { hasText: title }) }).first();
	if ((await fold.count()) && (await fold.getAttribute('open')) === null) await fold.locator('summary').first().click();
}

const SCAN_OUT = 'Scan an item or kit label';
const SCAN = 'Scan a label';

/** One guide's steps: the pictures it takes, and what to do on a page of its own (signed in, at desktop size). */
type Step = [names: string, walk: (page: Page, main: Locator) => Promise<void>];

/** Walks the steps, four at a time. One that fails is reported at the end; the others still make their pictures. */
async function walk(signedIn: Page, steps: Step[]): Promise<void> {
	const waiting = steps.filter(([names]) => !ONLY || names.split(' ').some((n) => ONLY.has(n)));
	const lane = async () => {
		for (let next = waiting.shift(); next; next = waiting.shift()) {
			const page = await signedIn.context().newPage();
			page.setDefaultTimeout(8000);
			await next[1](page, page.locator('main')).catch((e) => missing.push(`${next[0]}: ${e.stack}`));
			await page.close();
		}
	};
	await Promise.all([lane(), lane(), lane(), lane()]);
}

const LOOP = '46-out-and-back';
/** The README's first picture: the answer to each of three steps, side by side. On a phone, one under the other. */
async function outAndBack(browser: Browser, cards: Record<'light' | 'dark', Buffer[]>): Promise<void> {
	const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 2 });
	const steps = ['Scan it out', 'See who has it', 'Scan it back'];
	for (const [scheme, end] of [['light', ''], ['dark', '-dark']] as const) {
		const ink = scheme === 'dark' ? '#f0f2f5' : '#15171c', paper = scheme === 'dark' ? '#15171c' : '#fff';
		const parts = cards[scheme].map((c, i) => `<section><h2><b>${i + 1}</b>${steps[i]}</h2><img src="data:image/png;base64,${c.toString('base64')}"></section>`).join('');
		for (const [name, width, row] of [[LOOP, 1140, true], [`${LOOP}-phone`, 390, false]] as const) {
			await page.setContent(`<style>body{margin:0}main{width:${width}px;box-sizing:border-box;padding:${row ? 18 : 14}px;display:grid;grid-template-columns:${row ? 'repeat(3,1fr)' : '1fr'};gap:${row ? 20 : 12}px;background:${paper};color:${ink};border:1px solid rgb(127 127 127/.45);border-radius:14px;font-family:system-ui,sans-serif}h2{margin:0 0 ${row ? 10 : 6}px;font-size:${row ? 19 : 17}px;font-weight:650;display:flex;align-items:center;gap:9px}b{width:26px;height:26px;border-radius:50%;background:#1f5bc4;color:#fff;font-size:15px;display:grid;place-items:center}img{display:block;width:100%}</style><main>${parts}</main>`);
			await page.waitForTimeout(200);
			await save(`${name}${end}`, await page.locator('main').screenshot({ omitBackground: true }));
		}
	}
	await page.close();
}

/** A rental from the booking to the return, with a picture of each step. */
async function thereAndBack(browser: Browser, page: Page): Promise<string> {
	const cards: Record<'light' | 'dark', Buffer[]> = { light: [], dark: [] };
	/** One card of the page as a narrow window draws it. */
	const card = async (part: Locator) => {
		if (ONLY && !ONLY.has(LOOP)) return;
		await page.setViewportSize({ width: 480, height: 900 });
		for (const scheme of ['light', 'dark'] as const) {
			await page.emulateMedia({ colorScheme: scheme });
			await page.waitForTimeout(200);
			cards[scheme].push(await part.first().screenshot());
		}
		await page.emulateMedia({ colorScheme: 'light' });
		await page.setViewportSize(DESKTOP.viewport!);
	};
	await page.goto('/admin/bookings/new');
	await fillBooking(page, 'Customer', 'Leo Grant', ['Camcorder']);
	// The list cut down to what was just asked for, so its number shows.
	await page.getByLabel('Find gear').fill('Camcorder');
	await take(page, '07-new-booking', { marks: [page.getByLabel('Customer', { exact: true }), page.getByLabel('Pickup'), page.getByLabel('Camcorder', { exact: true }), page.getByRole('button', { name: 'Book it' })] });
	await page.getByLabel('Find gear').fill('');
	await page.getByLabel('Tripod', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it' }).click();
	await page.waitForURL(/\/bookings\/\d+/);
	const booking = page.url().replace(/\?.*$/, '');
	const camcorder = await scanUntil(page, booking, SCAN_OUT, await codesOf(page, 'Camcorder'), 'ok');
	const box = page.locator('.card', { has: page.getByLabel(SCAN_OUT) });
	await take(page, '08-scan-out', { marks: [page.getByLabel(SCAN_OUT), page.locator('[data-result]')], until: box, phone: { top: box } });
	await card(page.locator('[data-result]'));
	await page.goto('/admin/who');
	await card(page.locator('.list-panel', { hasText: 'Leo Grant' }));
	await scanUntil(page, booking, SCAN_OUT, await codesOf(page, 'Tripod'), 'ok');
	await page.goto('/admin/who');
	await take(page, '10-who-has-what', { marks: [page.getByLabel('Who has this one?')] });
	await page.goto('/admin/scan');
	await page.getByLabel(SCAN).fill(camcorder);
	await page.getByLabel(SCAN).press('Enter');
	await page.locator('[data-result]').first().waitFor();
	await take(page, '09-check-in', { marks: [page.getByLabel(SCAN), page.locator('[data-result]'), page.getByText('It came back earlier?')] });
	await card(page.locator('[data-result]'));
	if (cards.light.length) await outAndBack(browser, cards);
	return camcorder;
}

async function rental(browser: Browser, base: string): Promise<void> {
	const owner = await signIn(browser, base, 'owner@example.org');
	await install(owner, 'Calendar', 'Kiosks', 'Packages', 'Staffing schedule', 'API', 'Webhooks');

	await makePackage(owner);

	await walk(owner, [
		['02-today 44-menu', async (page, main) => {
			await page.goto('/admin');
			// The card for a program's first days, answered as its owner would.
			const keep = main.getByRole('button', { name: 'Keep it as it is' });
			if (await keep.count()) {
				await keep.click();
				await keep.waitFor({ state: 'detached' });
			}
			await take(page, '02-today', { marks: [main.getByRole('link', { name: 'Scan', exact: true }), main.getByRole('link', { name: 'New rental' }), main.getByRole('heading', { name: /^Picking up today/ })] });
			// The whole window, so the menu the guides speak of has been seen once. On a phone it is behind the Menu button.
			if (ONLY && !ONLY.has('44-menu')) return;
			await page.goto('/admin/bookings');
			const pages = page.locator('header.side');
			await lightAndDark(page, '44-menu', { whole: true, ring: pages });
			await page.setViewportSize(PHONE);
			await page.locator('summary.menu-btn').click();
			await lightAndDark(page, '44-menu-phone', { whole: true, ring: page.locator('summary.menu-btn') });
		}],
		['03-gear-list 45-whole-window', async (page, main) => {
			await page.goto('/admin/models');
			await take(page, '03-gear-list', { marks: [main.getByRole('link', { name: 'Import a spreadsheet' }), main.getByRole('link', { name: 'Add a model' }), main.getByRole('link', { name: 'Kits', exact: true }), main.getByLabel('Find a model')] });
			// A smaller window, so its words can be read at the README's width. It ends between two rows of the list.
			await page.setViewportSize({ width: 1280, height: 780 });
			await take(page, '45-whole-window', { whole: true });
			await page.setViewportSize({ width: 1440, height: 900 });
		}],
		['04-spreadsheet-check', async (page) => {
			await page.goto('/admin/sheets?sheet=items');
			await page.getByLabel('Paste your gear list').fill('4 Tripods\n12 C-stands\nField monitor, 2\n20 Sandbags');
			await page.getByRole('button', { name: 'Check it' }).click();
			await page.waitForLoadState('networkidle');
			await take(page, '04-spreadsheet-check');
		}],
		['05-model-page', async (page, main) => {
			await page.goto('/admin/models');
			await main.getByRole('link', { name: 'Camcorder', exact: true }).first().click();
			await main.getByRole('link', { name: 'Edit model' }).waitFor();
			await take(page, '05-model-page', { marks: [main.getByRole('link', { name: 'Print labels for these' }), main.getByRole('link', { name: 'Edit model' }), main.getByRole('heading', { name: 'Pictures' })] });
		}],
		['06-labels', async (page, main) => {
			await page.goto('/admin/labels');
			await take(page, '06-labels', { marks: [main.getByText('Label stock').first(), main.getByLabel('Labels already used on the first sheet'), main.getByText('Print the usual way').first()] });
		}],
		// A role made from the ready ones, and what somebody in it sees the first time they sign in after it needs a second step.
		['33-roles 61-second-step', async (page, main) => {
			await page.goto('/admin/settings/roles');
			for (const name of ['Counter', 'Accounting']) await main.getByRole('checkbox', { name, exact: true }).check();
			await main.getByRole('button', { name: 'Add the ticked roles' }).click();
			const card = main.locator('.card', { has: page.getByRole('heading', { name: 'Second step at sign-in' }) });
			await card.getByRole('checkbox', { name: 'Accounting', exact: true }).check();
			await card.getByRole('button', { name: 'Save' }).click();
			await main.getByText('needs a second step').first().waitFor();
			await page.goto('/admin/settings/roles');
			const mine = main.locator('.card', { has: page.getByRole('heading', { name: 'Your roles' }) });
			await take(page, '33-roles', { top: mine, from: mine, until: card.getByRole('group', { name: 'Who needs one' }), phone: { top: card, from: card } });
			const db = new Database(join(work, 'rental', 'app.db'));
			db.prepare("INSERT INTO staff (name, email, password_hash, role, role_id, created_at) SELECT 'Priya Nair', 'priya@example.org', password_hash, 'staff', (SELECT id FROM roles WHERE name = 'Accounting'), created_at FROM staff WHERE email = 'owner@example.org'").run();
			db.close();
			const theirs = await signIn(browser, base, 'priya@example.org', DESKTOP, (path) => path.endsWith('/second'));
			await theirs.getByRole('heading', { name: 'Set up a second step' }).waitFor();
			await take(theirs, '61-second-step');
			await theirs.close();
		}],
		// One rental from the booking to the return: these pictures belong together.
		['07-new-booking 08-scan-out 09-check-in 10-who-has-what 11-item-page 46-out-and-back', async (page, main) => {
			const camcorder = await thereAndBack(browser, page);
			await page.goto(`/admin/items?q=${camcorder}`);
			await main.locator('table a[href*="/admin/items/"]').first().click();
			await main.getByRole('heading', { name: 'History' }).waitFor();
			await take(page, '11-item-page', { marks: [main.getByRole('link', { name: 'Print its label' }), main.getByRole('heading', { name: 'History' })] });
		}],
		['12-person-page', async (page, main) => {
			await page.goto('/admin/borrowers');
			await main.getByRole('link', { name: 'Ada Park' }).first().click();
			const details = main.getByRole('heading', { name: 'Details', exact: true });
			await details.waitFor();
			await take(page, '12-person-page', { marks: [main.getByRole('link', { name: 'New rental' }), details] });
		}],
		['14-home-page 15-shop 16-cart', async () => {
			const page = await visitor(browser, base);
			await page.goto('/');
			await take(page, '14-home-page');
			await showFree(page);
			await take(page, '15-shop', { whole: true });
			await page.getByRole('button', { name: /^Add/ }).first().click();
			await page.waitForLoadState('networkidle');
			await page.goto('/cart');
			await take(page, '16-cart', { whole: true, phone: { whole: false, from: page.getByRole('heading', { name: 'In your cart' }), until: page.locator('main').getByText(/^Deposit/).last() } });
		}],
		['17-storefront', async (page, main) => {
			await page.goto('/admin/p/storefront');
			await take(page, '17-storefront', { marks: [main.getByRole('link', { name: 'Open the shop' }), main.getByRole('link', { name: /^Shop settings/ }), main.getByRole('heading', { name: 'Online orders' })] });
		}],
		['18-invoice 42-customer-invoice', async (page, main) => {
			await page.goto('/admin/p/pricing');
			await main.getByRole('link', { name: /^INV-/ }).first().click();
			await main.getByRole('heading', { name: 'Charges' }).waitFor();
			await take(page, '18-invoice', { marks: [main.getByRole('link', { name: 'Take a payment' }), main.getByRole('link', { name: /^Download the (invoice|quote) \(PDF\)/ })] });
			// The same invoice as the customer opens it from the email, signed in nowhere.
			const link = await main.getByRole('link', { name: /\/pub\// }).or(main.locator('a[href*="/pub/pricing"]')).first().getAttribute('href');
			if (!link) throw new Error('The invoice has no link for the customer.');
			const theirs = await visitor(browser, base, { ...DESKTOP, viewport: { width: 820, height: 1050 } });
			await theirs.goto(link);
			await take(theirs, '42-customer-invoice', { until: theirs.getByRole('link', { name: 'Download the invoice (PDF)' }) });
		}],
		// The papers of the first rental and of the one that is out, as the printer gets them.
		['47-invoice-pdf 48-pull-list 49-checkout-list 50-still-out', async (page, main) => {
			await page.goto('/admin/p/pricing');
			await main.getByRole('link', { name: /^INV-/ }).first().click();
			await takePaper(page, '47-invoice-pdf', (await main.getByRole('link', { name: /^Download the (invoice|quote) \(PDF\)/ }).getAttribute('href'))!);
			await page.goto('/admin/bookings');
			const list = async (who: string, kind: string) => `${(await main.locator('tr, li', { hasText: who }).locator('a[href*="/admin/bookings/"]').first().getAttribute('href'))!.replace(/\?.*$/, '')}/list.pdf?kind=${kind}`;
			await takePaper(page, '48-pull-list', await list('Ben Ortiz', 'pull'));
			await takePaper(page, '49-checkout-list', await list('Ada Park', 'out'));
			await takePaper(page, '50-still-out', await list('Maya Chen', 'due'));
		}],
		['19-quote 51-quote-pdf', async (page, main) => {
			await page.goto('/admin/p/pricing/quote?new=1');
			await pick(main.getByLabel('Customer', { exact: true }), 'Maya Chen');
			await main.getByRole('button', { name: 'Make the quote' }).click();
			await main.getByRole('heading', { name: 'Lines' }).waitFor();
			for (const gear of ['Mirrorless camera', 'LED light panel', 'Shotgun microphone']) {
				await unfold(page, 'Add a line');
				await main.locator('select[name="gear"]').selectOption({ label: gear });
				await main.locator('input[name="days"]').first().fill('3');
				await main.getByRole('button', { name: 'Add the line' }).click();
				await main.locator('table').getByText(gear).first().waitFor();
			}
			// Opened again, not reloaded: a reload would send the last line a second time.
			const quote = new URL(page.url());
			await page.goto(`${quote.pathname}?id=${quote.searchParams.get('id')}`);
			await main.getByRole('heading', { name: 'Lines' }).waitFor();
			await take(page, '19-quote');
			await takePaper(page, '51-quote-pdf', `/admin/p/pricing/files/quote.pdf?id=${quote.searchParams.get('id')}`);
		}],
		['20-package', async (page, main) => {
			await page.goto('/admin/p/packages');
			await main.getByRole('link', { name: 'Two-camera package' }).click();
			await main.getByRole('heading', { name: 'What’s in it' }).waitFor();
			await take(page, '20-package');
		}],
		['22-kiosk', async () => {
			// A browser of its own: locking a kiosk locks every page of that browser.
			const page = await signIn(browser, base, 'owner@example.org');
			await page.goto('/admin/p/kiosks');
			await page.locator('main table a[href*="/open"]').first().click();
			await page.getByRole('button', { name: 'Lock this screen as a kiosk' }).click();
			await page.getByRole('button', { name: /^Rent gear/ }).waitFor();
			await take(page, '22-kiosk', { from: page.locator('main h1').locator('xpath=preceding-sibling::*[1]').or(page.getByRole('heading', { name: 'What would you like to do?' })) });
		}],
		['55-ask-for-more-time 55-more-time', async (page, main) => {
			await install(page, 'Customer portal');
			await page.goto('/admin/settings/plugins/portal');
			await page.getByRole('checkbox', { name: /^Let them ask for more time/ }).check();
			await page.getByRole('button', { name: 'Save Customer portal settings' }).click();
			await page.getByText('Customer portal: settings saved.').waitFor();
			// Signed in as whoever has gear out: no email goes from here, so their session is written down directly.
			const token = randomBytes(24).toString('hex'), at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
			const db = new Database(join(work, 'rental', 'app.db'));
			db.prepare("INSERT INTO p_portal_sessions (token_hash, borrower_id, created_at, last_used_at, expires_at) SELECT ?, borrower_id, ?, ?, ? FROM bookings WHERE status = 'out' AND return_at > ? ORDER BY id LIMIT 1").run(createHash('sha256').update(token).digest('hex'), at(0), at(0), at(30), at(0));
			db.close();
			const theirs = await browser.newContext({ baseURL: base, viewport: page.viewportSize()!, timezoneId: ZONE });
			await theirs.addCookies([{ name: 'ps_portal_session', value: token, url: base }]);
			const account = await theirs.newPage();
			await account.goto('/account');
			const rental = account.locator('li.rental').first();
			await rental.getByText('Ask for more time').click();
			await rental.getByLabel(/^Anything we should know/).fill('Rain stopped us today, we need one more day.');
			await take(account, '55-ask-for-more-time', { top: rental, from: rental });
			await rental.getByRole('button', { name: /^Ask/ }).click();
			await rental.getByText(/^You asked to keep it until/).waitFor();
			await theirs.close();
			await page.goto('/admin/p/portal/more-time');
			await take(page, '55-more-time', { marks: [main.getByText('Asks for', { exact: true }), main.getByRole('button', { name: 'Yes, until then' }), main.getByRole('button', { name: 'No', exact: true })] });
		}],
		['57-what-would-work 57-waiting-for-gear', async (page, main) => {
			await install(page, 'Waitlist');
			await install(page, 'Customer portal');
			await page.goto('/admin/settings/plugins/waitlist');
			await page.getByRole('checkbox', { name: /^Let people join by themselves/ }).check();
			await page.getByRole('button', { name: 'Save Waitlist settings' }).click();
			await page.getByText('Waitlist: settings saved.').waitFor();
			// Every one of a camera booked for three days, then somebody else asks for one of them.
			const wall = (days: number, hour: string) => `${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)}T${hour}`, dates = `pickup=${wall(20, '10:00')}&return=${wall(23, '16:00')}`;
			await page.goto(`/admin/bookings/new?${dates}`);
			const row = main.getByRole('row', { name: /Mirrorless camera/ }).first(), box = row.getByRole('spinbutton');
			const key = (await box.getAttribute('name'))!, all = (await box.getAttribute('max'))!;
			const people = await main.locator('select[name="borrower"] option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).filter(Boolean));
			await main.locator('select[name="borrower"]').selectOption(people[0]);
			await box.fill(all);
			await page.getByRole('button', { name: 'Book it' }).click();
			await page.waitForURL(/created=1/);
			await page.goto(`/admin/bookings/new?${dates}&borrower=${people[2]}&${key}=1&ask=${key}`);
			const works = main.getByRole('region', { name: 'What would work' }), links = works.getByRole('listitem').getByRole('link');
			await take(page, '57-what-would-work', { top: works, from: works, marks: [links.nth(0), links.nth(1), works.getByRole('link', { name: /waitlist/ })] });
			await works.getByRole('link', { name: /waitlist/ }).click();
			await page.getByRole('button', { name: 'Add to the waitlist' }).click();
			await page.getByText(/Added\. /).first().waitFor();
			// Their own account: no email goes from here, so their session is written down directly.
			const token = randomBytes(24).toString('hex'), at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
			const db = new Database(join(work, 'rental', 'app.db'));
			db.prepare('INSERT INTO p_portal_sessions (token_hash, borrower_id, created_at, last_used_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(createHash('sha256').update(token).digest('hex'), Number(people[2]), at(0), at(0), at(7));
			db.close();
			const theirs = await browser.newContext({ baseURL: base, viewport: page.viewportSize()!, timezoneId: ZONE });
			await theirs.addCookies([{ name: 'ps_portal_session', value: token, url: base }]);
			const account = await theirs.newPage();
			await account.goto('/account/waiting');
			await take(account, '57-waiting-for-gear', { marks: [account.getByRole('heading', { name: /^You are waiting for/ }), account.getByRole('heading', { name: 'Wait for something' })] });
			await theirs.close();
		}],
		['56-get-ready', async (page, main) => {
			// A booking for a later day, half of it fetched already.
			await page.goto('/admin/bookings?show=reserved');
			const links = await main.locator('table a[href*="/admin/bookings/"]').evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute('href')!))]);
			for (const href of links) {
				await page.goto(href);
				if (!(await page.getByLabel('Scan what you take off the shelf').count())) continue;
				for (let i = 0; i < 2; i++) {
					const fold = main.locator('details', { hasText: 'No label to scan? Set one aside' }).first();
					if (!(await fold.count())) break;
					if (!(await fold.getAttribute('open').then((o) => o !== null))) await fold.locator('summary').click();
					await fold.getByRole('button', { name: /^Set aside/ }).first().click();
					await page.waitForLoadState('networkidle');
				}
				if (await main.getByRole('heading', { name: /^Set aside: / }).count()) break;
			}
			await page.goto(page.url().replace(/[?#].*$/, ''));
			await take(page, '56-get-ready', { from: main.getByRole('heading', { name: /^Set aside: / }), marks: [main.getByLabel('Scan what you take off the shelf'), main.getByRole('heading', { name: /^Set aside: / })] });
		}],
		['31-staffing-schedule', async (page) => {
			await page.goto('/admin/p/staffing/schedule?suggest=1');
			const accept = page.getByRole('button', { name: /^Accept all/ });
			if (await accept.count()) await accept.click();
			await page.waitForLoadState('networkidle');
			await page.goto('/admin/p/staffing/schedule');
			await take(page, '31-staffing-schedule');
		}],
		['32-rules', async (page, main) => {
			await page.goto('/admin/settings/rules');
			await take(page, '32-rules', { marks: [main.getByLabel('Default (days)'), main.getByText(/^Add an exception/)] });
		}],
		['35-home-page-settings', async (page, main) => {
			await page.goto('/admin/settings/home');
			await take(page, '35-home-page-settings', { marks: [main.getByLabel('Headline', { exact: true }), main.getByLabel('Photo', { exact: true })] });
		}],
		['38-api-keys', async (page) => {
			await page.goto('/admin/p/api');
			await take(page, '38-api-keys', { top: page.getByRole('heading', { name: 'Make a key' }), until: page.getByRole('button', { name: 'Make the key' }) });
		}],
		['39-webhooks', async (page, main) => {
			await page.goto('/admin/p/webhooks');
			await unfold(page, 'Add an endpoint');
			await main.getByLabel('Address to post to').fill('https://hooks.example.org/cinecheck');
			await main.getByRole('button', { name: 'Add the endpoint' }).click();
			await page.waitForLoadState('networkidle');
			await page.goto('/admin/p/webhooks');
			await take(page, '39-webhooks');
		}],
		['21-calendar', async (page, main) => {
			await page.goto('/admin/p/calendar');
			// From the first day with something on it.
			const day = main.locator('xpath=(.//table)[1]/preceding::h2[1]');
			await take(page, '21-calendar', { top: day, from: day });
		}],
		...(['34-plugins /admin/settings/plugins', '36-colors /admin/settings/colors', '37-system-status /admin/settings/status', '40-settings /admin/settings'].map(plain))
	]);
}

async function school(browser: Browser, base: string): Promise<void> {
	const teacher = await signIn(browser, base, 'teacher@example.org');
	await install(teacher, 'Checkout agreement', 'Class rosters', 'Productions', 'Incidents and repairs', 'Inventory audits', 'Tags (NFC and RFID)', 'Semesters');

	await walk(teacher, [
		['58-shared-clock', async (page, main) => {
			await install(page, 'Time tracking');
			await page.goto('/admin/p/time-tracking');
			await main.locator('summary', { hasText: 'The shared clock' }).click();
			await main.getByLabel('A PIN').fill('2580');
			await main.getByLabel('The same PIN again').fill('2580');
			await main.getByRole('button', { name: /^(Get my number|Change my PIN)$/ }).click();
			const said = main.getByRole('status').filter({ hasText: 'Type it with your PIN' });
			await said.waitFor();
			const number = /\d+/.exec(await said.innerText())![0];
			// A shift since this morning, so the press ends it.
			const db = new Database(join(work, 'school', 'app.db'));
			db.prepare('DELETE FROM p_time_tracking_shifts').run();
			db.prepare('INSERT INTO p_time_tracking_shifts (staff_id, in_at) VALUES (1, ?)').run(new Date(Date.now() - 3.25 * 3_600_000).toISOString());
			db.close();
			// Locked, as it stands on a counter: in a browser of its own.
			const own = await signIn(browser, base, 'teacher@example.org');
			await own.goto('/admin/p/time-tracking/clock');
			await own.getByRole('button', { name: 'Lock this screen as a kiosk' }).click();
			await own.getByLabel('Your number').fill(number);
			await own.getByLabel('Your PIN').fill('2580');
			await own.getByRole('button', { name: 'Clock in or out' }).click();
			const done = own.getByRole('status').filter({ hasText: 'Clocked' });
			await done.waitFor();
			await take(own, '58-shared-clock', { marks: [done] });
			await own.context().close();
		}],
		['59-leaving', async (page, main) => {
			await install(page, 'Staffing schedule', 'Calendar');
			const db = new Database(join(work, 'school', 'app.db')), at = new Date().toISOString();
			const add = (name: string, email: string) => Number(db.prepare("INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (?, ?, 'x', 'staff', ?)").run(name, email, at).lastInsertRowid);
			const jo = add('Jo Reed', 'jo.reed@example.org');
			add('Kit Park', 'kit.park@example.org');
			for (const day of [2, 4]) db.prepare("INSERT INTO p_staffing_shifts (staff_id, place, weekday, start_min, end_min, published, created_at) VALUES (?, 'counter', ?, 600, 780, 1, ?)").run(jo, day, at);
			db.prepare("INSERT INTO p_rosters_classes (name, instructor, term, created_at) VALUES ('Video 2', 'Jo Reed', 'Spring', ?)").run(at);
			db.prepare("INSERT INTO p_calendar_feeds (token_hash, label, created_at, created_by) VALUES ('sample', 'My phone', ?, ?)").run(at, jo);
			db.close();
			await page.goto(`/admin/settings/people/${jo}/remove`);
			await main.locator('select[name="to"]').selectOption({ label: 'Kit Park' });
			await take(page, '59-leaving', { marks: [main.locator('fieldset').first().locator('legend'), main.locator('select[name="to"]')], until: main.getByRole('button', { name: 'Remove Jo Reed' }) });
			// Gone again: the pictures after this one show the sample's own people.
			const gone = new Database(join(work, 'school', 'app.db'));
			gone.prepare('DELETE FROM p_staffing_shifts WHERE staff_id = ?').run(jo);
			gone.prepare("DELETE FROM p_rosters_classes WHERE name = 'Video 2' AND instructor = 'Jo Reed'").run();
			gone.prepare('DELETE FROM p_calendar_feeds WHERE created_by = ?').run(jo);
			gone.prepare("DELETE FROM staff WHERE email IN ('jo.reed@example.org', 'kit.park@example.org')").run();
			gone.close();
		}],
		// Ben isn't trained on the mirrorless camera, so its scan is refused.
		['23-refused-scan', async (page) => {
			const booking = await makeCheckout(page, 'Ben Ortiz', ['Mirrorless camera']);
			await scanUntil(page, booking, SCAN_OUT, await codesOf(page, 'Mirrorless camera'), 'refused');
			await take(page, '23-refused-scan', { marks: [page.locator('[data-result]')], phone: { top: page.locator('.card', { has: page.getByLabel(SCAN_OUT) }) } });
		}],
		['13-sign-agreement 52-agreement-to-sign 53-signed-agreement', async (page) => {
			const id = (await makeCheckout(page, 'Ada Park', ['Camcorder', 'Tripod'])).split('/').pop();
			await page.goto(`/admin/bookings/${id}`);
			await page.getByRole('link', { name: 'Sign the checkout agreement' }).first().click();
			await page.getByRole('heading', { name: 'Checkout agreement' }).waitFor();
			await take(page, '13-sign-agreement', { marks: [page.getByRole('button', { name: /^Lock this screen/ }), page.locator('label', { hasText: /I agree to/ })] });
			// The same agreement on paper: the one to print and sign by hand, and the record of one signed here.
			await takePaper(page, '52-agreement-to-sign', `/admin/p/checkout-agreement/files/blank.pdf?booking=${id}`);
			if (ONLY && !ONLY.has('53-signed-agreement')) return;
			for (const box of await page.locator('.section-agree input').all()) await box.check();
			await page.getByLabel('Type your full name').fill('Ada Park');
			const pad = page.locator('canvas').first();
			await pad.scrollIntoViewIfNeeded();
			const at = (await pad.boundingBox())!;
			// A made-up signature, in one stroke.
			for (let i = 0; i <= 60; i++) {
				const x = at.x + at.width * (0.12 + 0.011 * i), y = at.y + at.height * (0.5 + 0.28 * Math.sin(i / 2.6) * Math.cos(i / 17));
				await page.mouse.move(x, y);
				if (!i) await page.mouse.down();
			}
			await page.mouse.up();
			await page.getByRole('button', { name: 'Sign for this gear' }).click();
			await page.waitForURL(/signed=/);
			await takePaper(page, '53-signed-agreement', `/admin/p/checkout-agreement/files/record.pdf?booking=${id}`);
		}],
		['24-production', async (page, main) => {
			await page.goto('/admin/p/productions');
			const form = main.locator('#new');
			await form.getByLabel('Title').fill('The Last Bus');
			await pick(form.locator('select[name="borrower"]'), 'Ben Ortiz');
			await form.getByLabel(/^What it is/).fill('A five-minute short about the night bus, shot around the school.');
			const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
			await form.getByLabel(/^First day/).fill(inDays(9));
			await form.getByLabel(/^Last day/).fill(inDays(11));
			await form.getByRole('button').last().click();
			await page.getByText('The Last Bus').first().waitFor();
			await page.waitForLoadState('networkidle');
			await main.getByText('Name the crew', { exact: true }).click();
			await main.locator('textarea[name="crew"]').fill('Ada Park\nMaya Chen');
			await main.getByRole('button', { name: 'Save the crew' }).click();
			await main.getByText('Change the crew', { exact: true }).waitFor();
			await page.waitForLoadState('networkidle');
			await take(page, '24-production');
		}],
		['25-class-rosters', async (page, main) => {
			await page.goto('/admin/p/rosters');
			await page.getByLabel('Roster file (CSV)').setInputFiles('tests/fixtures/class-roster.csv');
			await page.getByRole('button', { name: 'Check the roster' }).click();
			await page.getByRole('button', { name: /^Import/ }).click();
			await page.waitForLoadState('networkidle');
			await page.goto('/admin/p/rosters');
			await take(page, '25-class-rosters', { marks: [main.getByRole('link', { name: 'Download the template (CSV)' }), main.getByRole('button', { name: 'Check the roster' })] });
		}],
		['43-semesters', async (page, main) => {
			// A term that is still ahead, so it refuses none of the checkouts in the other pictures.
			const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
			await page.goto('/admin/p/semesters');
			await main.locator('input[name="name"]').fill('Next semester');
			for (const [name, n] of [['first_day', 30], ['last_day', 135], ['last_out', 128], ['return_by', 133]] as const) await main.locator(`input[name="${name}"]`).fill(day(n));
			await main.getByRole('button', { name: 'Add the term' }).click();
			await page.waitForURL(/\/term\?/);
			await page.goto('/admin/p/semesters');
			await take(page, '43-semesters');
		}],
		['26-lab-check-in', async () => {
			const page = await signIn(browser, base, 'teacher@example.org');
			await page.goto('/admin/p/lab-checkin');
			await page.getByRole('link', { name: /^Open the check-in screen/ }).first().click();
			await page.getByRole('button', { name: 'Lock this screen as a kiosk' }).click();
			await page.getByRole('button', { name: 'Lock this screen as a kiosk' }).waitFor({ state: 'detached' });
			await take(page, '26-lab-check-in');
		}],
		['27-incident', async (page, main) => {
			await page.goto('/admin/p/incidents');
			await unfold(page, 'Report damage or a problem');
			await main.getByLabel(/^Scan or type the item/).fill((await codesOf(page, 'Tripod')).at(-1)!);
			await main.getByLabel('What happened').selectOption({ label: 'Damage' });
			await main.getByLabel('What is wrong').fill('One leg lock is cracked and the leg slides down.');
			await main.getByLabel(/^Photos of the damage/).setInputFiles('src/lib/samples/gear/tripod.jpg');
			await main.getByRole('button', { name: 'Open the incident' }).click();
			await page.waitForLoadState('networkidle');
			await page.goto('/admin/p/incidents');
			await main.locator('table a[href*="/incident?id="]').first().click();
			await main.getByRole('heading', { name: 'Change the status' }).waitFor();
			await take(page, '27-incident', { marks: [main.getByRole('heading', { name: 'Change the status' }), main.getByRole('heading', { name: 'Photos', exact: true }), main.getByRole('heading', { name: 'Repair', exact: true })] });
		}],
		['54-owed', async (page, main) => {
			await page.goto('/admin/p/incidents');
			await unfold(page, 'Report damage or a problem');
			await main.getByLabel(/^Scan or type the item/).fill((await codesOf(page, 'Shotgun microphone')).at(-1)!);
			await main.getByLabel('What happened').selectOption({ label: 'Lost or missing' });
			await main.getByLabel('What is wrong').fill('Left on the train after the shoot.');
			await main.getByRole('button', { name: 'Open the incident' }).click();
			const owed = page.getByRole('region', { name: 'What is owed' });
			await owed.locator('select[name="borrower"]').selectOption({ index: 1 });
			await owed.getByLabel('What it comes to').fill('320');
			await owed.getByLabel('Due').fill(new Date(Date.now() + 21 * 86_400_000).toISOString().slice(0, 10));
			await owed.getByRole('button', { name: 'Write it down' }).click();
			await owed.getByLabel('Amount').first().fill('120');
			await owed.getByLabel('Paid by').selectOption({ label: 'Card' });
			await owed.getByRole('button', { name: 'Record the payment' }).click();
			await owed.getByRole('link', { name: 'PDF' }).waitFor();
			await page.goto(page.url().replace(/&opened=1.*|#.*/, ''));
			await take(page, '54-owed', { marks: [owed.getByRole('heading', { name: 'What is owed' })] });
		}],
		['28-audit', async (page, main) => {
			await page.goto('/admin/p/audits');
			await main.locator('select[name="scope"]').selectOption({ label: 'Category: Audio' });
			await main.getByRole('button', { name: 'Start scanning' }).click();
			await main.getByRole('heading', { name: /^Audit:/ }).waitFor();
			for (const code of (await codesOf(page, 'Shotgun microphone')).slice(0, 2)) {
				await page.getByLabel('Scan a label').fill(code);
				await page.getByLabel('Scan a label').press('Enter');
				await page.waitForLoadState('networkidle');
			}
			await take(page, '28-audit', { marks: [page.getByLabel('Scan a label'), main.getByText('Put labels on the print list').first()] });
		}],
		['30-dashboard', async (page) => {
			await page.goto('/admin/p/dashboards');
			await page.locator('main svg').first().waitFor();
			await page.waitForTimeout(1500); // The charts load one after another.
			await take(page, '30-dashboard');
		}],
		['60-gear-use', async (page) => {
			// The sample's gear came today: here it has been in the room a while, and most of it has a value.
			{
				const db = new Database(join(work, 'school', 'app.db'));
				const long = new Date(Date.now() - 200 * 86_400_000).toISOString();
				for (const t of ['items', 'models']) db.prepare(`UPDATE ${t} SET created_at = ?`).run(long);
				db.prepare("UPDATE record_fields SET made = ? WHERE entity IN ('item', 'model')").run(long);
				const worth = db.prepare("INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES ('core', 'value', 'model', ?, ?, ?) ON CONFLICT DO NOTHING");
				const price: Record<string, number> = { Cameras: 129900, Lighting: 42500, Audio: 22900, Grip: 17900 };
				(db.prepare('SELECT m.id, m.name, c.name AS category FROM models m LEFT JOIN categories c ON c.id = m.category_id ORDER BY m.id').all() as Array<{ id: number; name: string; category: string }>).forEach((m, i) => { if (i % 9 !== 8) worth.run(m.id, long, String(/cable|card|batter|sandbag|cube|clamp/i.test(m.name) ? 2900 : (price[m.category] ?? 4900))); });
				db.close();
			}
			await page.goto('/admin/p/dashboards');
			await page.locator('main').getByRole('link', { name: 'Inventory', exact: true }).click();
			await page.waitForLoadState('networkidle');
			await page.locator('main svg').first().waitFor();
			await page.waitForTimeout(1500);
			await take(page, '60-gear-use');
		}],
		...(['29-read-tags /admin/p/tags/read', '41-set-up-guide /admin/settings/guide'].map(plain))
	]);
}

/** A demo server's own page, before and after a visitor chooses. */
async function demo(browser: Browser, base: string): Promise<void> {
	const page = await visitor(browser, base);
	page.setDefaultTimeout(30_000);
	await page.goto('/demo');
	await take(page, '62-demo');
	await page.getByRole('button', { name: 'Try a rental house' }).click();
	await page.waitForURL(/\/admin/);
	await page.goto('/demo');
	await take(page, '63-demo-yours');
	await page.close();
}

/** A page that needs nothing but opening: "<name> <address>". */
function plain(line: string): Step {
	const [name, path] = line.split(' ');
	return [name, async (page) => {
		const answer = await page.goto(path);
		if (!answer?.ok()) return void missing.push(`${name}: ${path} answered ${answer?.status()}`);
		await take(page, name);
	}];
}

/** The shop's package: made, filled and put on the shop, as the guide says. */
async function makePackage(page: Page): Promise<void> {
	const main = page.locator('main');
	await page.goto('/admin/p/packages');
	await main.locator('input[name="name"]').fill('Two-camera package');
	await main.locator('input[name="price"]').fill('260.00');
	await main.getByRole('button', { name: 'Make the package' }).click();
	await main.getByRole('heading', { name: 'What’s in it' }).waitFor();
	for (const [gear, n] of [['Mirrorless camera', '2'], ['Tripod', '2'], ['LED light panel', '2'], ['Shotgun microphone', '1']]) {
		await main.locator('#add select[name="part"]').selectOption({ label: gear });
		await main.locator('#add input[name="qty"]').fill(n);
		await main.getByRole('button', { name: 'Add to the package' }).click();
		await main.locator('table').getByText(gear).first().waitFor();
	}
	await main.locator('textarea[name="words"]').fill('Two angles and two lights, for a panel or a live show.');
	await main.locator('input[name="online"]').check();
	await main.getByRole('button', { name: 'Save', exact: true }).click();
	await page.waitForLoadState('networkidle');
}

async function fillBooking(page: Page, who: string, name: string, gear: string[]): Promise<void> {
	await pick(page.getByLabel(who, { exact: true }), name);
	for (const g of gear) await page.getByLabel(g, { exact: true }).fill('1');
	await page.getByLabel(gear.at(-1)!, { exact: true }).press('Tab');
	await page.waitForTimeout(500); // The running total follows the numbers.
}

/** A school checkout picked up now; its address. */
async function makeCheckout(page: Page, name: string, gear: string[]): Promise<string> {
	await page.goto('/admin/bookings/new');
	await fillBooking(page, 'Student', name, gear);
	await page.getByRole('button', { name: 'Book it' }).click();
	await page.waitForURL(/\/bookings\/\d+/);
	return page.url().replace(/\?.*$/, '');
}

/** On the home page: asks what is free for two days next week. */
async function showFree(page: Page): Promise<void> {
	const { from, to } = dates();
	await page.getByLabel('Pick-up date').fill(from);
	await page.getByLabel('Return date').fill(to);
	await page.getByRole('button', { name: 'Show what’s free' }).click();
	await page.waitForURL(/\/gear/);
}

const started = Date.now();
let failed: unknown;
const browser = await chromium.launch();
try {
	const [shop, class_, fresh] = await Promise.all(['rental', 'school', 'new'].map((n) => serve(n)));
	if (!ONLY || ONLY.has('62-demo') || ONLY.has('63-demo-yours')) await demo(browser, await serve('demo', { DEMO: 'on' })).catch((e) => missing.push(`demo: ${e.stack}`));
	const first = await visitor(browser, fresh);
	await first.goto('/admin/setup');
	await take(first, '01-setup', { until: first.locator('label.sample:visible') });
	await Promise.all([seed(shop, 'seed-rental.mjs'), seed(class_, 'seed-demo.mjs', 'seed-plugins.mjs')]);
	addPastCheckouts('school');
	const ends = await Promise.allSettled([rental(browser, shop), school(browser, class_)]);
	for (const e of ends) if (e.status === 'rejected') missing.push(String(e.reason?.stack ?? e.reason));
	for (const n of ONLY ?? []) if (!made.includes(n)) missing.push(`There is no picture called ${n}.`);
	if (missing.length) failed = new Error(`Not as the guides say:\n${missing.join('\n')}`);
	console.log(`${made.length} pictures in ${OUT}, ${Math.round((Date.now() - started) / 1000)} s`);
} catch (e) {
	failed = e;
} finally {
	await browser.close();
	for (const s of servers) s.kill();
	// Windows keeps a database file open for a moment after its server ends.
	await new Promise((r) => setTimeout(r, 500));
	rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
if (failed) throw failed;
