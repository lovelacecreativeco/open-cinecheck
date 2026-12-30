// Reads a QR code out of a picture, for browsers whose camera can't read labels by itself (Safari, Firefox and Chrome
// on Windows). No library and nothing fetched from elsewhere: CameraScan loads this file only when it is needed.
// The steps are the standard's (ISO/IEC 18004): dark and light, the three corner squares, the grid between them, the
// mask, the error correction and the text.

/** A picture as brightness, 0 (black) to 255 (white), row by row. */
export interface Gray { data: Uint8Array | Uint8ClampedArray; width: number; height: number }
type Point = { x: number; y: number };
type Square = Point & { size: number; seen: number };
/** Dark modules by row, then column. */
type Grid = Uint8Array[];

/**
 * A canvas's pixels as brightness.
 * @param rgba Four bytes a pixel, as `getImageData` gives them.
 */
export function grayOf(rgba: Uint8ClampedArray, width: number, height: number): Gray {
	const data = new Uint8Array(width * height);
	for (let i = 0, p = 0; i < data.length; i++, p += 4) data[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
	return { data, width, height };
}

/**
 * The text of the QR code in a picture.
 * @returns Null when there is none, or none that can be read whole: nothing is ever guessed.
 */
export function readQr(img: Gray): string | null {
	if (img.width < 21 || img.height < 21) return null;
	const dark = darkOf(img);
	const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < img.width && y < img.height ? dark[y * img.width + x] : 0);
	// The likeliest corners are worth many tries; a picture of nothing isn't, several times a second on a phone.
	for (const [i, [a, b, c]] of threes(cornersOf(at, img.width, img.height)).entries()) {
		const text = readFrom(at, a, b, c, i < 2);
		if (text !== null) return text;
	}
	return null;
}

// ---------- the picture ----------

/** Dark or light by what is around each pixel, so a shadow across a label doesn't matter. */
function darkOf({ data, width: w, height: h }: Gray): Uint8Array {
	const sum = new Float64Array((w + 1) * (h + 1));
	for (let y = 0; y < h; y++) {
		let row = 0;
		for (let x = 0; x < w; x++) {
			row += data[y * w + x];
			sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row;
		}
	}
	const r = Math.max(8, Math.round(Math.max(w, h) / 10)), out = new Uint8Array(w * h);
	for (let y = 0; y < h; y++) {
		const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
		for (let x = 0; x < w; x++) {
			const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
			const mean = (sum[y1 * (w + 1) + x1] - sum[y0 * (w + 1) + x1] - sum[y1 * (w + 1) + x0] + sum[y0 * (w + 1) + x0]) / ((y1 - y0) * (x1 - x0));
			out[y * w + x] = data[y * w + x] < mean - 6 ? 1 : 0;
		}
	}
	return out;
}
type At = (x: number, y: number) => number;

/** Whether five runs are a corner square's: 1, 1, 3, 1, 1. Its width in modules' sevenths, or 0. */
function finderSize(n: readonly number[]): number {
	const total = n[0] + n[1] + n[2] + n[3] + n[4];
	if (total < 7 || !n[0] || !n[1] || !n[3] || !n[4]) return 0;
	const m = total / 7, slack = Math.max(m * 0.6, 0.9);
	return Math.abs(n[0] - m) < slack && Math.abs(n[1] - m) < slack && Math.abs(n[2] - 3 * m) < 3 * slack && Math.abs(n[3] - m) < slack && Math.abs(n[4] - m) < slack ? m : 0;
}

/** The runs through a pixel along one direction, dark in the middle: their sizes, and how far the middle one's center is
 *  from the pixel's near edge. */
function runsThrough(at: At, x: number, y: number, dx: number, dy: number, most: number): { runs: number[]; mid: number } | null {
	const side = (sign: number) => {
		const n = [0, 0, 0];
		let i = sign > 0 ? 1 : 0;
		for (let k = 0; k < 3; k++) {
			const want = k === 1 ? 0 : 1;
			while (n[k] <= most && at(x + sign * i * dx, y + sign * i * dy) === want) { n[k]++; i++; if (i > 7 * most) return null; }
			if (n[k] > most || (k > 0 && !n[k])) return null;
		}
		return n;
	};
	const back = side(-1), on = side(1);
	if (!back || !on) return null;
	return { runs: [back[2], back[1], back[0] + on[0], on[1], on[2]], mid: (on[0] - back[0]) / 2 + 1 };
}

/** Every place that looks like a corner square, most seen first. */
function cornersOf(at: At, w: number, h: number): Square[] {
	const found: Square[] = [], step = h > 400 ? 2 : 1;
	for (let y = 0; y < h; y += step) {
		const n = [0, 0, 0, 0, 0];
		let was = 0;
		for (let x = 0; x <= w; x++) {
			const now = x < w ? at(x, y) : 0;
			if (now === was && x < w) { n[4]++; continue; }
			// A dark run just ended: the last five runs may be one.
			if (was === 1 && finderSize(n)) {
				const cx = Math.floor(x - n[4] - n[3] - n[2] / 2), most = n[0] + n[1] + n[2] + n[3] + n[4];
				const v = runsThrough(at, cx, y, 0, 1, most);
				if (v && finderSize(v.runs)) {
					const cy = y + v.mid, a = runsThrough(at, cx, Math.floor(cy), 1, 0, most);
					const size = a ? finderSize(a.runs) : 0;
					if (a && size) add(found, { x: cx + a.mid, y: cy, size: (size + finderSize(v.runs)) / 2, seen: 1 });
				}
			}
			n.shift(); n.push(1);
			was = now;
		}
	}
	return found.sort((a, b) => b.seen - a.seen).slice(0, 12);
}
function add(found: Square[], p: Square): void {
	const near = found.find((f) => Math.abs(f.x - p.x) < f.size * 2 && Math.abs(f.y - p.y) < f.size * 2 && Math.abs(f.size - p.size) < Math.max(1, f.size * 0.6));
	if (!near) { if (found.length < 150) found.push(p); return; } // speckle, not a label
	const n = near.seen + 1;
	near.x += (p.x - near.x) / n; near.y += (p.y - near.y) / n; near.size += (p.size - near.size) / n; near.seen = n;
}

const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
/** One module's true size: a line across a turned square is longer than its side, by the angle it is turned. */
const straight = (a: Point, b: Point, size: number) => (size * Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y))) / far(a, b);
/** Three squares that can be one code, as top left, top right, bottom left; the likeliest first. */
function threes(all: Square[]): Array<[Square, Square, Square]> {
	const out: Array<{ of: [Square, Square, Square]; cost: number }> = [];
	for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) for (let k = j + 1; k < all.length; k++) {
		const t = [all[i], all[j], all[k]];
		// The corner across from the longest side is the top left one.
		const sides = [far(t[1], t[2]), far(t[0], t[2]), far(t[0], t[1])], top = sides.indexOf(Math.max(...sides));
		const [p, q] = [0, 1, 2].filter((x) => x !== top);
		const a = far(t[top], t[p]), b = far(t[top], t[q]), sizes = t.map((s) => s.size), size = straight(t[top], t[p], (sizes[0] + sizes[1] + sizes[2]) / 3);
		const cost = Math.abs(a - b) / Math.max(a, b) + Math.abs(sides[top] ** 2 - a * a - b * b) / (a * a + b * b) + (Math.max(...sizes) - Math.min(...sizes)) / size;
		if (Math.min(a, b) < size * 10 || cost > 2) continue;
		const cross = (t[p].x - t[top].x) * (t[q].y - t[top].y) - (t[p].y - t[top].y) * (t[q].x - t[top].x);
		out.push({ of: cross > 0 ? [t[top], t[p], t[q]] : [t[top], t[q], t[p]], cost });
	}
	return out.sort((a, b) => a.cost - b.cost).slice(0, 10).map((x) => x.of);
}

// ---------- the grid ----------

/** The way from a unit square to four points, and back: how a flat code lies in a tilted picture. */
type Plane = [number, number, number, number, number, number, number, number, number];
function toFour(p: readonly Point[]): Plane {
	const [a, b, c, d] = p, dx3 = a.x - b.x + c.x - d.x, dy3 = a.y - b.y + c.y - d.y;
	const dx1 = b.x - c.x, dx2 = d.x - c.x, dy1 = b.y - c.y, dy2 = d.y - c.y, den = dx1 * dy2 - dx2 * dy1;
	const g = (dx3 * dy2 - dx2 * dy3) / den, h = (dx1 * dy3 - dx3 * dy1) / den;
	return [b.x - a.x + g * b.x, d.x - a.x + h * d.x, a.x, b.y - a.y + g * b.y, d.y - a.y + h * d.y, a.y, g, h, 1];
}
const inverse = ([a, b, c, d, e, f, g, h, i]: Plane): Plane => [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];
const times = (m: Plane, n: Plane): Plane => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => m[r * 3] * n[c] + m[r * 3 + 1] * n[c + 3] + m[r * 3 + 2] * n[c + 6])) as Plane;
const place = (m: Plane, x: number, y: number): Point => { const w = m[6] * x + m[7] * y + m[8]; return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w }; };

function readFrom(at: At, tl: Square, tr: Square, bl: Square, hard: boolean): string | null {
	const size = straight(tl, tr, (tl.size + tr.size + bl.size) / 3);
	const guess = Math.round(((far(tl, tr) + far(tl, bl)) / 2 / size + 7 - 17) / 4);
	for (const v of [guess, guess - 1, guess + 1, guess - 2, guess + 2]) {
		if (v < 1 || v > 40) continue;
		const n = 17 + 4 * v;
		for (const br of fourths(at, tl, tr, bl, v, hard && Math.abs(v - guess) < 2)) {
			const e = br.inset, from = toFour([{ x: 3.5, y: 3.5 }, { x: n - 3.5, y: 3.5 }, { x: n - e, y: n - e }, { x: 3.5, y: n - 3.5 }]);
			const m = times(toFour([tl, tr, br, bl]), inverse(from));
			const grid: Grid = Array.from({ length: n }, (_, y) => Uint8Array.from({ length: n }, (_, x) => { const p = place(m, x + 0.5, y + 0.5); return at(Math.floor(p.x), Math.floor(p.y)); }));
			const text = decodeGrid(grid);
			if (text !== null) return text;
		}
	}
	return null;
}

/** Steps away from where the fourth corner ought to be, in modules, nearest first: how far a leaning camera moves it. */
const NUDGES = [-3, -2, -1, 0, 1, 2, 3].flatMap((x) => [-3, -2, -1, 0, 1, 2, 3].map((y) => ({ x: x * 0.8, y: y * 0.8 }))).sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y)).slice(0, 37);

/** Where the fourth corner may be: the small square near it when there is one, else around where the other three put it.
 *  Trying many is safe: a grid read crooked fails its own check bytes. */
function fourths(at: At, tl: Square, tr: Square, bl: Square, version: number, hard: boolean): Array<Point & { inset: number }> {
	const flat = { x: tr.x + bl.x - tl.x, y: tr.y + bl.y - tl.y, inset: 3.5 }, out: Array<Point & { inset: number }> = [];
	if (version > 1) {
		const n = 17 + 4 * version, k = 1 - 3 / (n - 7), size = straight(tl, tr, (tl.size + tr.size + bl.size) / 3);
		const want = { x: tl.x + k * (flat.x - tl.x), y: tl.y + k * (flat.y - tl.y) };
		const ux = { x: (tr.x - tl.x) / (n - 7), y: (tr.y - tl.y) / (n - 7) }, uy = { x: (bl.x - tl.x) / (n - 7), y: (bl.y - tl.y) / (n - 7) };
		const near: Array<Point & { inset: number; score: number }> = [], reach = Math.max(4, version > 6 ? 8 : 5) * size, step = Math.max(1, size / 3);
		for (let dy = -reach; dy <= reach; dy += step) for (let dx = -reach; dx <= reach; dx += step) {
			const cx = want.x + dx, cy = want.y + dy;
			if (!at(Math.floor(cx), Math.floor(cy))) continue;
			// Five by five: dark outside, light between, dark in the middle.
			let score = 0;
			for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
				const dark = Math.max(Math.abs(i), Math.abs(j)) !== 1 ? 1 : 0;
				if (at(Math.floor(cx + i * ux.x + j * uy.x), Math.floor(cy + i * ux.y + j * uy.y)) === dark) score++;
			}
			if (score >= 22) near.push({ x: cx, y: cy, inset: 6.5, score: score - Math.hypot(dx, dy) / reach });
		}
		near.sort((a, b) => b.score - a.score);
		// The middle of the best ones that lie together is truer than any one of them.
		if (near.length) {
			const best = near.filter((p) => far(p, near[0]) < size && p.score > near[0].score - 2);
			out.push({ x: best.reduce((s, p) => s + p.x, 0) / best.length, y: best.reduce((s, p) => s + p.y, 0) / best.length, inset: 6.5 }, near[0]);
		}
	}
	const m = 10 + 4 * version, ax = { x: (tr.x - tl.x) / m, y: (tr.y - tl.y) / m }, ay = { x: (bl.x - tl.x) / m, y: (bl.y - tl.y) / m };
	return [...out, ...(hard ? NUDGES : NUDGES.slice(0, 1)).map((k) => ({ x: flat.x + k.x * ax.x + k.y * ay.x, y: flat.y + k.x * ax.y + k.y * ay.y, inset: 3.5 }))];
}

// ---------- the code ----------

// By error correction level as the format bits number them: 0 is M, 1 is L, 2 is H, 3 is Q. One entry a version.
const EC_EACH = [
	[10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
	[7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
	[17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
	[13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
];
const BLOCKS = [
	[1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
	[1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
	[1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
	[1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68]
];

const FORMATS = Array.from({ length: 32 }, (_, d) => {
	let r = d << 10;
	for (let i = 14; i >= 10; i--) if ((r >> i) & 1) r ^= 0x537 << (i - 10);
	return ((d << 10) | r) ^ 0x5412;
});
const bits = (n: number) => { let c = 0; for (; n; n &= n - 1) c++; return c; };

/** Which level and mask: read twice on the code, and taken only when it is close to a real one. */
function formatOf(g: Grid): { level: number; mask: number } | null {
	const n = g.length;
	const one: Array<[number, number]> = [[0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8], [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0]];
	const two = Array.from({ length: 15 }, (_, i): [number, number] => (i < 7 ? [8, n - 1 - i] : [n - 15 + i, 8]));
	let best = { d: 9, f: 0 };
	// `one` lists bit 14 last along the column and row; both are read from the highest bit.
	for (const cells of [one.map(([a, b]): [number, number] => [b, a]), two.map(([a, b]): [number, number] => [b, a]), one, two]) {
		const v = cells.reduce((acc, [y, x]) => (acc << 1) | g[y][x], 0);
		for (let f = 0; f < 32; f++) { const d = bits(v ^ FORMATS[f]); if (d < best.d) best = { d, f }; }
	}
	return best.d <= 3 ? { level: best.f >> 3, mask: best.f & 7 } : null;
}

const MASKS: ReadonlyArray<(x: number, y: number) => boolean> = [
	(x, y) => (x + y) % 2 === 0, (_, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
	(x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
	(x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0
];

/** Where the small squares are, along either side. */
function alignment(version: number): number[] {
	if (version === 1) return [];
	const count = Math.floor(version / 7) + 2, step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
	return [6, ...Array.from({ length: count - 1 }, (_, i) => 4 * version + 10 - (count - 2 - i) * step)];
}

/**
 * The text a whole grid holds.
 * @param g The code's squares, row by row, 1 for dark, without its white edge.
 * @returns The text, or null when it isn't a code or too much of it is damaged.
 */
export function decodeGrid(g: Grid): string | null {
	const n = g.length, version = (n - 17) / 4, f = formatOf(g);
	if (!f) return null;
	// What holds no data: the corners, the timing lines, the small squares, the format and the version.
	const taken = Array.from({ length: n }, () => new Uint8Array(n));
	const box = (x0: number, y0: number, w: number, h: number) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) taken[y][x] = 1; };
	box(0, 0, 9, 9); box(n - 8, 0, 8, 9); box(0, n - 8, 9, 8); box(6, 0, 1, n); box(0, 6, n, 1);
	const al = alignment(version);
	for (const y of al) for (const x of al) if (!((x === 6 && y === 6) || (x === 6 && y === n - 7) || (x === n - 7 && y === 6))) box(x - 2, y - 2, 5, 5);
	if (version >= 7) { box(n - 11, 0, 3, 6); box(0, n - 11, 6, 3); }
	// The bits, two columns at a time from the right, up and down in turn.
	const raw: number[] = [];
	let byte = 0, count = 0;
	for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
		if (right === 6) right--;
		for (let i = 0; i < n; i++) for (const x of [right, right - 1]) {
			const y = up ? n - 1 - i : i;
			if (taken[y][x]) continue;
			byte = (byte << 1) | (g[y][x] ^ (MASKS[f.mask](x, y) ? 1 : 0));
			if (++count === 8) { raw.push(byte); byte = 0; count = 0; }
		}
	}
	// Back into its blocks, each put right by its own check bytes.
	const blocks = BLOCKS[f.level][version - 1], ec = EC_EACH[f.level][version - 1], short = Math.floor(raw.length / blocks), longer = raw.length % blocks;
	const parts = Array.from({ length: blocks }, (_, i) => new Uint8Array(short + (i >= blocks - longer ? 1 : 0)));
	let p = 0;
	for (let i = 0; i <= short - ec; i++) for (const b of parts) if (i < b.length - ec) b[i] = raw[p++];
	for (let i = 0; i < ec; i++) for (const b of parts) b[b.length - ec + i] = raw[p++];
	const data: number[] = [];
	for (const b of parts) {
		if (!correct(b, ec)) return null;
		for (let i = 0; i < b.length - ec; i++) data.push(b[i]);
	}
	return textOf(Uint8Array.from(data), version);
}

// Arithmetic of the error correction: bytes as a field of 256.
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = x & 128 ? (x << 1) ^ 0x11d : x << 1; }
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const div = (a: number, b: number) => (a ? EXP[LOG[a] + 255 - LOG[b]] : 0);
/** A polynomial (lowest power first) at a point. */
const evalAt = (p: readonly number[], x: number) => p.reduceRight((acc, c) => mul(acc, x) ^ c, 0);

/** Puts a block's wrong bytes right in place. False when too many are wrong. */
function correct(b: Uint8Array, ec: number): boolean {
	const poly = Array.from(b).reverse(), syn = () => Array.from({ length: ec }, (_, i) => evalAt(poly, EXP[i]));
	const s = syn();
	if (s.every((x) => !x)) return true;
	// Berlekamp and Massey: the shortest rule the sums follow names where the wrong bytes are.
	let c = [1], prev = [1], len = 0, m = 1, last = 1;
	for (let i = 0; i < ec; i++) {
		let d = s[i];
		for (let j = 1; j <= len; j++) d ^= mul(c[j] ?? 0, s[i - j]);
		if (!d) { m++; continue; }
		const next = c.slice(), k = div(d, last);
		for (let j = 0; j < prev.length; j++) next[j + m] = (next[j + m] ?? 0) ^ mul(k, prev[j]);
		for (let j = 0; j < next.length; j++) next[j] ??= 0;
		if (2 * len <= i) { len = i + 1 - len; prev = c; last = d; m = 1; } else m++;
		c = next;
	}
	if (len * 2 > ec) return false;
	const where: number[] = [];
	for (let i = 0; i < b.length; i++) if (!evalAt(c, EXP[(255 - i) % 255])) where.push(i);
	if (where.length !== len) return false;
	// Forney: how wrong each of them is.
	const omega = Array.from({ length: ec }, (_, i) => { let v = 0; for (let j = 0; j <= Math.min(i, len); j++) v ^= mul(c[j] ?? 0, s[i - j]); return v; });
	const slope = c.map((v, i) => (i % 2 ? v : 0)).slice(1);
	for (const i of where) {
		const inv = EXP[(255 - i) % 255], d = evalAt(slope, inv);
		if (!d) return false;
		poly[i] ^= mul(EXP[i % 255], div(evalAt(omega, inv), d));
	}
	if (syn().some((x) => x)) return false;
	b.set(poly.reverse());
	return true;
}

const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
/** The segments of a code as text: digits, letters, bytes (UTF-8, else Latin) and kanji. */
function textOf(data: Uint8Array, version: number): string | null {
	let at = 0;
	const left = () => data.length * 8 - at;
	const take = (n: number) => { let v = 0; for (let i = 0; i < n; i++, at++) v = v * 2 + ((data[at >> 3] >> (7 - (at & 7))) & 1); return v; };
	const size = version < 10 ? 0 : version < 27 ? 1 : 2;
	let out = '';
	while (left() >= 4) {
		const mode = take(4);
		if (mode === 0) break;
		if (mode === 7) { const b = take(8); if (b & 128) take(b & 64 ? 16 : 8); continue; }
		if (mode === 5) continue;
		if (mode === 9) { take(8); continue; }
		if (mode === 3) { take(16); continue; }
		const kind = [1, 2, 4, 8].indexOf(mode);
		if (kind < 0) return null;
		let n = take([[10, 12, 14], [9, 11, 13], [8, 16, 16], [8, 10, 12]][kind][size]);
		if (left() < [n * 3, n * 5, n * 8, n * 13][kind]) return null;
		if (mode === 1) {
			for (; n >= 3; n -= 3) out += String(take(10)).padStart(3, '0');
			if (n) out += String(take(n === 2 ? 7 : 4)).padStart(n, '0');
		} else if (mode === 2) {
			for (; n >= 2; n -= 2) { const v = take(11); out += (ALNUM[Math.floor(v / 45)] ?? '') + ALNUM[v % 45]; }
			if (n) out += ALNUM[take(6)] ?? '';
		} else {
			const bytes = new Uint8Array(mode === 4 ? n : n * 2);
			if (mode === 4) for (let i = 0; i < n; i++) bytes[i] = take(8);
			else for (let i = 0; i < n; i++) { const v = take(13), w = Math.floor(v / 0xc0) * 256 + (v % 0xc0), k = w + (w < 0x1f00 ? 0x8140 : 0xc140); bytes[2 * i] = k >> 8; bytes[2 * i + 1] = k & 255; }
			if (mode === 8) out += new TextDecoder('shift_jis').decode(bytes);
			else try { out += new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { out += new TextDecoder('latin1').decode(bytes); }
		}
	}
	return out || null;
}
