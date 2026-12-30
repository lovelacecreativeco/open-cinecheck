// A QR code for a page: one SVG path, drawn on the server so the browser loads nothing for it.
import QRCode from 'qrcode';

/**
 * A QR as one SVG path on an `n`-cell grid.
 * @param text What the QR says.
 * @returns The path, and how many cells wide the grid is.
 */
export function qrPath(text: string): { path: string; n: number } {
	const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
	const n = qr.modules.size;
	let path = '';
	for (let r = 0; r < n; r++) {
		let c = 0;
		while (c < n) {
			if (!qr.modules.get(r, c)) {
				c++;
				continue;
			}
			let run = 1;
			while (c + run < n && qr.modules.get(r, c + run)) run++;
			path += `M${c} ${r}h${run}v1h-${run}z`;
			c += run;
		}
	}
	return { path, n };
}
