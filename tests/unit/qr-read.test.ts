// Our own QR reader (qr-read.ts), against codes made by the library that makes our labels: every size and level, tilted,
// turned, small, shaded, blurred and dirty. What it can't read whole it doesn't read at all.
import QRCode from 'qrcode';
import { describe, expect, it } from 'vitest';
import { decodeGrid, grayOf, readQr, type Gray } from '../../src/lib/qr-read';

type Level = 'L' | 'M' | 'Q' | 'H';
const made = (text: string, level: Level = 'M', version?: number) => {
	const { modules } = QRCode.create(text, { errorCorrectionLevel: level, version });
	const n = modules.size;
	return Array.from({ length: n }, (_, y) => Uint8Array.from({ length: n }, (_, x) => (modules.get(y, x) ? 1 : 0)));
};
let seed = 1;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

/** A photo of a code: `size` pixels a module, turned, leaning away, in uneven light, with noise and blur. */
function photo(grid: Uint8Array[], o: { size?: number; turn?: number; lean?: number; noise?: number; shade?: number; blur?: boolean; w?: number; h?: number } = {}): Gray {
	const n = grid.length, size = o.size ?? 5, w = o.w ?? 480, h = o.h ?? 480, a = o.turn ?? 0, lean = o.lean ?? 0;
	let data = new Uint8ClampedArray(w * h);
	const c = Math.cos(a), s = Math.sin(a), dot = (x: number, y: number) => {
		const u = x - w / 2, v = y - h / 2, k = 1 + (lean * v) / h, X = (u * c + v * s) / size / k + n / 2, Y = (v * c - u * s) / size / k + n / 2;
		return X >= 0 && Y >= 0 && X < n && Y < n && grid[Math.floor(Y)][Math.floor(X)] ? 30 : 225;
	};
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
		const v = (dot(x + 0.25, y + 0.25) + dot(x + 0.75, y + 0.75)) / 2;
		data[y * w + x] = v * (1 - (o.shade ?? 0) * (x / w)) + (rnd() - 0.5) * (o.noise ?? 0);
	}
	if (o.blur) {
		const d = data; data = new Uint8ClampedArray(d);
		for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { let t = 0; for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) t += d[(y + j) * w + x + i]; data[y * w + x] = t / 9; }
	}
	return { data, width: w, height: h };
}
const LABEL = 'K7M2QX9A', LINK = 'https://gear.example.org/t/K7M2QX9A';

describe('the grid', () => {
	it('reads every size at every level', () => {
		for (let v = 1; v <= 40; v++) for (const level of ['L', 'M', 'Q', 'H'] as const) {
			const text = `V${v}${level} ${'gear '.repeat(1)}`.slice(0, v === 1 ? 7 : 12);
			expect(decodeGrid(made(text, level, v))).toBe(text);
		}
	});
	it('reads digits, capitals, words with accents, other alphabets and long text', () => {
		for (const t of ['0', '01234567890123', '12', 'A7-B9 /X:', 'Caméra Ø', '機材 カメラ', 'Камера', LINK, 'x'.repeat(900), '7'.repeat(2000), 'AB1'.repeat(300)]) expect(decodeGrid(made(t))).toBe(t);
	});
	it('puts damage right up to what the level allows, and never answers with something else', () => {
		let read = 0, no = 0;
		for (let i = 0; i < 300; i++) {
			const g = made(LINK, 'H'), hits = Math.floor(rnd() * 160);
			for (let k = 0; k < hits; k++) { const y = Math.floor(rnd() * g.length), x = Math.floor(rnd() * g.length); g[y][x] ^= 1; }
			const t = decodeGrid(g);
			if (t === null) no++; else { read++; expect(t).toBe(LINK); }
		}
		expect(read).toBeGreaterThan(60);
		expect(no).toBeGreaterThan(60);
	});
});

describe('a photo', () => {
	it('reads a label held any way up', () => {
		for (const text of [LABEL, LINK]) for (let d = 0; d < 360; d += 15) expect([text, d, readQr(photo(made(text), { turn: (d * Math.PI) / 180, size: 6 }))]).toEqual([text, d, text]);
	});
	it('reads it small, big, leaning, in shade, noisy and a little out of focus', () => {
		const g = made(LINK);
		for (const o of [{ size: 3 }, { size: 13 }, { lean: 0.35, size: 7 }, { lean: -0.35, size: 7, turn: 0.4 }, { shade: 0.7 }, { noise: 60 }, { blur: true, size: 4 }, { shade: 0.5, noise: 30, blur: true, turn: 1, lean: 0.2, size: 6 }]) expect([o, readQr(photo(g, o))]).toEqual([o, LINK]);
	});
	it('reads most of a hundred hands: any turn, size, light and lean', () => {
		let n = 0;
		for (let i = 0; i < 100; i++) {
			const text = `ITEM${Math.floor(rnd() * 1e6)}`, last = { turn: rnd() * 6.3, size: 4 + rnd() * 6, lean: rnd() * 0.5 - 0.25, shade: rnd() * 0.5, noise: rnd() * 40, blur: rnd() > 0.5, w: 640, h: 480 }, got = readQr(photo(made(text), last));
			if (got !== null) { expect(got).toBe(text); n++; }
		}
		expect(n).toBeGreaterThanOrEqual(95);
	});
	it('finds nothing where there is nothing, and is quick about it', () => {
		const blank: Gray = { data: new Uint8Array(640 * 480).fill(200), width: 640, height: 480 };
		const noisy: Gray = { data: Uint8Array.from({ length: 640 * 480 }, () => rnd() * 255), width: 640, height: 480 };
		readQr(blank);
		const t = Date.now();
		expect([readQr(blank), readQr(noisy), readQr({ data: new Uint8Array(4), width: 2, height: 2 })]).toEqual([null, null, null]);
		expect(Date.now() - t).toBeLessThan(1500);
	});
	it('takes the brightness of a color picture', () => {
		expect([...grayOf(Uint8ClampedArray.from([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]), 3, 1).data]).toEqual([255, 0, 76]);
	});
});
