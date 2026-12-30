// Draws the sample gear pictures (not a test).
// Usage: node scripts/sample-pictures.mjs
// Renders every SVG in samples/gear/src to src/lib/samples/gear/<name>.jpg (960 x 720, JPEG quality 82) with
// Playwright's chromium, then writes samples/gear/contact-sheet.png with all of them at 160 px and at 64 px wide,
// so you can check that each one still reads as its object when it is small.
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(root, 'samples/gear/src');
const OUT = join(root, 'src/lib/samples/gear');
const SHEET = join(root, 'samples/gear/contact-sheet.png');
const W = 960;
const H = 720;

mkdirSync(OUT, { recursive: true });
const names = readdirSync(SRC)
	.filter((f) => f.endsWith('.svg'))
	.map((f) => f.slice(0, -4))
	.sort();

const browser = await chromium.launch({ args: ['--mute-audio'] });
const page = await browser.newPage({ viewport: { width: W, height: H } });

const sizes = [];
for (const name of names) {
	const svg = readFileSync(join(SRC, `${name}.svg`), 'utf8');
	await page.setContent(
		`<!doctype html><style>html,body{margin:0;background:#fff}svg{display:block;width:${W}px;height:${H}px}</style>${svg}`
	);
	const file = join(OUT, `${name}.jpg`);
	await page.screenshot({ path: file, type: 'jpeg', quality: 82, clip: { x: 0, y: 0, width: W, height: H } });
	sizes.push([name, statSync(file).size]);
}

// The contact sheet: five to a row at 160 px with the name under each, then one row of all of them at 64 px.
const src = (name) => `data:image/jpeg;base64,${readFileSync(join(OUT, `${name}.jpg`)).toString('base64')}`;
const sheet = `<!doctype html><style>
body{margin:0;padding:16px;background:#fff;font:12px system-ui,sans-serif;color:#333;width:${5 * 176}px}
.grid{display:grid;grid-template-columns:repeat(5,160px);gap:16px}
figure{margin:0}figure img{display:block;width:160px;height:120px}figcaption{margin-top:4px}
.small{display:flex;flex-wrap:wrap;gap:8px;margin-top:20px}.small img{width:64px;height:48px}
</style><div class="grid">${names.map((n) => `<figure><img src="${src(n)}"><figcaption>${n}</figcaption></figure>`).join('')}</div>
<div class="small">${names.map((n) => `<img src="${src(n)}" title="${n}">`).join('')}</div>`;
await page.setViewportSize({ width: 5 * 176 + 32, height: 400 });
await page.setContent(sheet);
await page.screenshot({ path: SHEET, fullPage: true });
await browser.close();

for (const [name, size] of sizes) console.log(`${(size / 1024).toFixed(1).padStart(6)} KB  ${name}.jpg`);
console.log(`${names.length} pictures, contact sheet at samples/gear/contact-sheet.png`);
