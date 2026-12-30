// Reading and writing NFC tags with the phone in hand: the browser's own NDEFReader, which only Chrome on Android has,
// and only on an https page. No library. Everywhere else a USB reader types the number, and nothing here is needed.
import { normalizeScan } from '../../lib/item-code.ts';

export interface Tap {
	/** The tag's own number as the phone gives it ("04:a2:2b…"), or '' when the tag gives none. */
	number: string;
	/** The first web address written on it, or ''. */
	link: string;
	/** Nothing is written on it. */
	empty: boolean;
}
interface NdefRecord { recordType: string; data?: DataView }
interface NdefReadingEvent extends Event { serialNumber?: string; message: { records: NdefRecord[] } }
interface NdefReader extends EventTarget {
	scan(o: { signal: AbortSignal }): Promise<void>;
	write(m: { records: Array<{ recordType: string; data: string }> }, o: { overwrite: boolean; signal: AbortSignal }): Promise<void>;
}
const Reader = (): (new () => NdefReader) | null => (globalThis as unknown as { NDEFReader?: new () => NdefReader }).NDEFReader ?? null;

/** Can this browser read a tag, here and now? */
export const canTap = () => typeof window !== 'undefined' && window.isSecureContext && !!Reader();
/** Why not, in words, for the page that explains it. */
export function whyNot(ua: string, secure: boolean): string {
	if (/iPhone|iPad|iPod/i.test(ua)) return 'An iPhone can’t add tags from a web page. Hold it to a tag that is already set up and the gear’s page opens. To add tags, use an Android phone with Chrome, or a USB reader on a computer.';
	if (/Android/i.test(ua)) return secure
		? 'This phone or browser can’t read tags from a web page. Use Chrome, and check that NFC is on in the phone’s settings.'
		: 'Reading tags needs a secure address (one that starts with https). Ask whoever runs this program.';
	return 'This device can’t read tags by itself. Plug in a USB reader that types the number, or open this page in Chrome on an Android phone.';
}

export function readTap(e: { serialNumber?: string; message: { records: NdefRecord[] } }): Tap {
	const records = e.message?.records ?? [];
	const url = records.find((r) => (r.recordType === 'url' || r.recordType === 'absolute-url') && r.data);
	return { number: e.serialNumber ?? '', link: url ? new TextDecoder().decode(url.data) : '', empty: records.every((r) => r.recordType === 'empty') };
}
/** Is the link on this tag one of ours, the kind any program like this one writes (/g/<code>)? Then it may be written over. */
export const ourLink = (link: string) => /^https?:\/\/[^\s/]+\/g\/[^\s/?#]+\/?$/i.test(link);
/** The gear a link names, for a box a person reads: the code, never the address. */
export const codeInLink = (link: string) => (ourLink(link) ? normalizeScan(link) : '');

const AGAIN_MS = 1200;
export class Taps {
	#reader: NdefReader | null = null;
	#stop: AbortController | null = null;
	#busy = false;
	#last = { number: '', at: 0 };

	/** Start listening. Answers null once it is, or why it couldn't, in words. Call it from a press. */
	async start(ontap: (t: Tap) => void, ontrouble: (words: string) => void): Promise<string | null> {
		const Made = Reader();
		if (!Made) return whyNot(navigator.userAgent, window.isSecureContext);
		this.stop();
		const stop = (this.#stop = new AbortController());
		const reader = (this.#reader = new Made());
		reader.addEventListener('reading', (e) => {
			// The tag being written answers as a reading as well: that one isn't a new tap.
			if (this.#busy || stop.signal.aborted) return;
			const tap = readTap(e as NdefReadingEvent);
			const key = tap.number || tap.link, now = Date.now();
			// A phone resting on a tag reads it over and over: once counts, until it has been away for a moment.
			const same = !!key && key === this.#last.number && now - this.#last.at < AGAIN_MS;
			this.#last = { number: key, at: now };
			if (!same) ontap(tap);
		});
		reader.addEventListener('readingerror', () => !this.#busy && !stop.signal.aborted && ontrouble('That tag couldn’t be read. Hold the phone still against it and try again.'));
		try {
			await reader.scan({ signal: stop.signal });
			return null;
		} catch (e) {
			this.stop();
			const name = (e as Error).name;
			if (name === 'NotAllowedError') return 'The browser wasn’t allowed to use NFC. Allow it for this site in the browser’s settings, then press the button again.';
			if (name === 'NotReadableError') return 'NFC is off, or another app is using it. Turn it on in the phone’s settings, then press the button again.';
			if (name === 'NotSupportedError') return 'This phone has no NFC. Use a USB reader, or a phone that has it.';
			return 'NFC didn’t start. Press the button to try again.';
		}
	}
	/** Write one link on the tag at the phone. Answers null when it is written, or why not, in words. */
	async write(link: string): Promise<string | null> {
		if (!this.#reader || !this.#stop) return 'NFC isn’t on.';
		this.#busy = true;
		try {
			await this.#reader.write({ records: [{ recordType: 'url', data: link }] }, { overwrite: true, signal: AbortSignal.any([this.#stop.signal, AbortSignal.timeout(5000)]) });
			return null;
		} catch (e) {
			const name = (e as Error).name;
			return name === 'NetworkError' || name === 'AbortError' || name === 'TimeoutError'
				? 'The tag was gone before the link was written.'
				: name === 'NotSupportedError' ? 'This tag can’t hold a link.' : 'This tag is locked, so the link can’t be written.';
		} finally {
			this.#busy = false;
			this.#last = { number: '', at: 0 };
		}
	}
	stop() {
		this.#stop?.abort();
		this.#stop = null;
		this.#reader = null;
	}
}
