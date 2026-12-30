// Every page that checks gear out or in by a scan asks the plugins first (`beforeScan`), so a tag that only says the gear
// is near can't move it. A new page that forgets to ask fails here.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.ts$/.test(e.name) ? [join(dir, e.name)] : []));
const SCANS = /\b(?:scanOut|scanIn|scanStation|scanOutAdding)\b\)?\(/g;

it('no page scans gear out or in without asking the plugins', () => {
	const pages = files('src/routes').map((f) => ({ f: f.replaceAll('\\', '/'), text: readFileSync(f, 'utf8') })).filter((p) => p.text.match(SCANS));
	expect(pages.length).toBeGreaterThan(2);
	for (const { f, text } of pages) {
		// Asked before each scan: as many questions as scans, and each scan has one above it.
		const asks = [...text.matchAll(/\bstoppedScan\(/g)].map((m) => m.index), scans = [...text.matchAll(SCANS)].map((m) => m.index);
		scans.forEach((at, i) => expect(asks[i], `${f} scans without asking stoppedScan first`).toBeLessThan(at));
	}
});
it('a program’s one scan asks too, both ways', () => {
	const core = readFileSync('src/lib/server/plugin-core.ts', 'utf8');
	for (const [way, scan] of [['out', 'await scanOut('], ['in', 'await scanIn(']]) {
		const ask = core.indexOf(`scanStop('${way}'`);
		expect(ask).toBeGreaterThan(0);
		expect(ask).toBeLessThan(core.indexOf(scan));
	}
});
