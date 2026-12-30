// The picture for a phone's home screen: the program's own logo when it is square and big enough, else a plain mark.
import { sniffImage } from '../images.ts';
import { readLogo } from './settings.ts';
import mark from './app-icon.png?inline';
import type { Store } from './db.ts';

/** The icon's bytes, what kind of picture it is and how many pixels wide. */
export async function appIcon(s?: Store): Promise<{ type: string; bytes: Buffer; size: number; own: boolean }> {
	const logo = await readLogo(s), is = logo ? sniffImage(logo.bytes) : null;
	if (logo && is && is.w === is.h && is.w >= 144) return { type: is.type, bytes: logo.bytes, size: is.w, own: true };
	return { type: 'image/png', bytes: Buffer.from(mark.slice(mark.indexOf(',') + 1), 'base64'), size: 512, own: false };
}
