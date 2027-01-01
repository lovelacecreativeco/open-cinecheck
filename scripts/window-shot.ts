// How every picture in the documents is taken and kept, for capture-docs-screenshots.ts, gallery-shots.mjs and
// readme-pictures.ts. Twice the pixels on a computer and three times on a phone, so words stay sharp on any screen; the
// whole window with its menu, never a slice out of the middle of a page; and no line of words cut through at the foot.
import type { Page } from '@playwright/test';
import Database from 'better-sqlite3';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** A computer's window: small enough that its words can be read where a document shows it. */
export const WINDOW = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 };
/** A phone's. */
export const PHONE = { width: 390, height: 844 };
/** The tallest a computer's window gets to take in all of a page. */
const TALLEST = 1120;

/**
 * Makes the window as tall as what is on the page, within reason, scrolled `from` this far down. A page longer than that
 * ends between two lines. `need` is how far down the page something has to show.
 */
export async function fitWindow(page: Page, { from = 0, need = 0 }: { from?: number; need?: number } = {}): Promise<void> {
	const { width, height } = page.viewportSize()!;
	const most = Math.max(TALLEST, Math.min(1500, Math.ceil(need - from)));
	const end = await page.evaluate(({ from, height, most }) => {
		const long = document.documentElement.scrollHeight - from;
		if (long <= most) return Math.max(height, long);
		// What stays where it is while the page scrolls says nothing about where the page can end.
		const stays = (e: Element | null): boolean => { for (; e; e = e.parentElement) if (/fixed|sticky/.test(getComputedStyle(e).position)) return true; return false; };
		const lines: DOMRect[] = [...document.querySelectorAll('main input, main select, main textarea, main .btn, main button, main img')].filter((e) => e.checkVisibility() && !stays(e)).map((e) => e.getBoundingClientRect());
		const walk = document.createTreeWalker(document.querySelector('main') ?? document.body, NodeFilter.SHOW_TEXT);
		for (let t = walk.nextNode(); t; t = walk.nextNode()) {
			const e = t.parentElement!;
			if (!t.nodeValue!.trim() || !e.checkVisibility() || e.closest('option, script, style, .visually-hidden') || stays(e)) continue;
			const range = document.createRange();
			range.selectNodeContents(t);
			lines.push(...range.getClientRects());
		}
		const at = scrollY - from;
		for (let y = most; y > Math.max(height, most - 260); y--) if (!lines.some((r) => r.width > 1 && r.top + at < y + 7 && r.bottom + at > y - 7)) return y;
		return most;
	}, { from, height, most });
	await page.setViewportSize({ width, height: Math.round(end) });
	await page.evaluate((y) => window.scrollTo(0, y), from);
}

/** A thin line around what is kept, with round corners: a white page on a white document has no edge of its own. */
export async function edge(page: Page, box: { x: number; y: number; width: number; height: number }): Promise<void> {
	await page.evaluate((b) => {
		const line = document.createElement('div');
		line.dataset.shotMark = '';
		Object.assign(line.style, { position: 'fixed', zIndex: '9998', pointerEvents: 'none', boxSizing: 'border-box', border: '1px solid rgb(127 127 127 / .5)', borderRadius: '12px', left: `${b.x}px`, top: `${b.y}px`, width: `${b.width}px`, height: `${b.height}px` });
		document.body.append(line);
	}, box);
}

/** Keeps a picture as a WebP with every pixel and color as it was; `round` cuts its corners, this many pixels. Needs ImageMagick (`magick`). */
export async function keep(file: string, png: Uint8Array, round = 0): Promise<void> {
	const raw = file.replace(/\.webp$/, '.shot.png');
	writeFileSync(raw, png);
	const corner = `fill black polygon 0,0 0,${round} ${round},0 fill white circle ${round},${round} ${round},0`;
	const cut = round ? ['(', '+clone', '-alpha', 'extract', '-draw', corner, '(', '+clone', '-flip', ')', '-compose', 'Multiply', '-composite', '(', '+clone', '-flop', ')', '-compose', 'Multiply', '-composite', ')', '-alpha', 'off', '-compose', 'CopyOpacity', '-composite'] : [];
	try {
		await run('magick', [raw, ...cut, '-strip', '-define', 'webp:lossless=true', '-define', 'webp:method=6', file]);
	} catch (e) {
		throw new Error(`${file} couldn't be kept. Is ImageMagick installed (magick)?\n${(e as Error).message}`, { cause: e });
	} finally {
		rmSync(raw, { force: true });
	}
}

/**
 * Puts real photos on a made-up server's gear, when GEAR_PHOTOS names a folder of them: `camcorder.jpg` is the Camcorder's.
 * The photos stay out of this repository: they belong to whoever took them. Without the folder the drawn samples stand.
 * @returns How many models got one.
 */
export function wearPhotos(database: string, folder = process.env.GEAR_PHOTOS): number {
	if (!folder) return 0;
	if (!existsSync(folder)) throw new Error(`GEAR_PHOTOS: there is no folder ${folder}`);
	const files = new Map(readdirSync(folder).filter((f) => f.endsWith('.jpg')).map((f) => [f.slice(0, -4), f]));
	const db = new Database(database);
	const models = db.prepare('SELECT id, name FROM models').all() as Array<{ id: number; name: string }>;
	const old = db.prepare('DELETE FROM model_pictures WHERE model_id = ?');
	const add = db.prepare("INSERT INTO model_pictures (model_id, sort, type, data, hash, w, h, size, alt, created_at) VALUES (?, 0, 'image/jpeg', ?, ?, ?, ?, ?, ?, ?)");
	let n = 0;
	for (const m of models) {
		const file = files.get(m.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''));
		if (!file) continue;
		const b = readFileSync(join(folder, file)), { w, h } = jpegSize(b);
		old.run(m.id);
		add.run(m.id, b.toString('base64'), createHash('sha256').update(b).digest('hex'), w, h, b.length, m.name, new Date().toISOString());
		n++;
	}
	db.close();
	return n;
}

/**
 * A month of checkouts that came back, so the dashboard's charts have something to draw. Written straight into the made-up
 * school's database, since nobody can check gear out last week through the app.
 */
export function addPastCheckouts(database: string): void {
	const db = new Database(database);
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

/** A JPEG's width and height, from its own header. */
function jpegSize(b: Buffer): { w: number; h: number } {
	for (let i = 2; i < b.length - 9; i += 2 + b.readUInt16BE(i + 2)) if (b[i] === 0xff && b[i + 1] >= 0xc0 && b[i + 1] <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(b[i + 1])) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
	throw new Error('That is not a JPEG.');
}
