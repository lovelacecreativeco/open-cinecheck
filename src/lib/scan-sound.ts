// The scan sounds: whoever scans is looking at the gear, not the screen. Three short tones that can't be mistaken for one
// another: yes (one high), no (two low), and "look at the screen" (a rising three: it goes out again today, or a label is
// waiting). Drawn by the browser, no files. Off or on is kept on this device (off until someone turns it on).
const KEY = 'cc-scan-sound';
/** Went well, refused, or somebody should look at the screen. */
export type ScanTone = 'ok' | 'no' | 'look';
/** The three sounds. They differ in number and pitch, so they can be told apart across a noisy room. */
export const TONES: Record<ScanTone, ReadonlyArray<{ hz: number; at: number; for: number }>> = {
	ok: [{ hz: 1320, at: 0, for: 0.09 }],
	no: [{ hz: 220, at: 0, for: 0.16 }, { hz: 180, at: 0.2, for: 0.24 }],
	look: [{ hz: 660, at: 0, for: 0.1 }, { hz: 880, at: 0.12, for: 0.1 }, { hz: 1175, at: 0.24, for: 0.2 }]
};
/** Which tone an answer gets: a check-in that has to go straight back out asks for a look, not a plain yes. */
export const toneFor = (r: { ok: boolean; held?: boolean; again?: boolean; calm?: boolean }): ScanTone => (r.ok ? (r.again ? 'look' : 'ok') : r.held || r.calm ? 'look' : 'no');

/** Is the sound on for this device? Off until somebody turns it on, and when the browser keeps nothing. */
export function soundOn(): boolean {
	try {
		return localStorage.getItem(KEY) === 'on';
	} catch {
		return false;
	}
}
/** Turns the sound on or off for this device. */
export function setSound(on: boolean) {
	try {
		localStorage.setItem(KEY, on ? 'on' : 'off');
	} catch {
		/* not kept: it lasts for this page */
	}
}
let ctx: AudioContext | null = null;
/**
 * Plays a sound. A browser that won't play one is left alone: the answer is on the screen too.
 * @param tone `ok`, `no`, or `look` for an answer that has to be read.
 */
export function play(tone: ScanTone) {
	try {
		ctx ??= new AudioContext();
		void ctx.resume();
		for (const n of TONES[tone]) {
			const o = ctx.createOscillator();
			const g = ctx.createGain();
			const t = ctx.currentTime + n.at;
			o.frequency.value = n.hz;
			g.gain.setValueAtTime(0.0001, t);
			g.gain.exponentialRampToValueAtTime(0.2, t + 0.01);
			g.gain.exponentialRampToValueAtTime(0.0001, t + n.for);
			o.connect(g).connect(ctx.destination);
			o.start(t);
			o.stop(t + n.for + 0.02);
		}
	} catch {
		/* no sound here: the answer is on the screen */
	}
}
