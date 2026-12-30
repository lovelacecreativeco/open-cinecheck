// A printer draws in dots. A square of a code two and a half dots wide comes out two here and three there, and a scanner
// reads the difference; so for a label stock whose printer is known, codes and stripes are drawn in whole dots. Pure.

/**
 * The thinnest bar for a printer whose dots are known, in inches: two of them, and never less than a hand scanner can see.
 * @param dpi Its dots in an inch.
 */
export const minBarAt = (dpi: number) => Math.ceil(Math.max(2, 0.005 * dpi) - 1e-9) / dpi;
/** A width in whole dots, never more than it was. Below one dot, or with the printer unknown, it stays as it is. */
export const wholeDots = (v: number, dpi?: number) => (dpi && v * dpi >= 1 - 1e-6 ? Math.floor(v * dpi + 1e-6) / dpi : v);
/** A place on the page moved to the nearest dot. */
export const nearestDot = (v: number, dpi?: number) => (dpi ? Math.round(v * dpi) / dpi : v);

/**
 * Where a QR code is drawn inside the room it has: in whole dots a square, in the middle.
 * @param room Its room, in inches.
 * @param n How many squares it is across.
 * @param dpi The printer's dots in an inch. Without it, or when a square would be a single dot, the code fills its room.
 */
export function qrInDots(room: { x: number; y: number; size: number }, n: number, dpi?: number): { x: number; y: number; size: number } {
	if (!dpi || (room.size / n) * dpi < 2 - 1e-6) return room;
	const size = wholeDots(room.size / n, dpi) * n, off = (room.size - size) / 2;
	return { x: room.x + off, y: room.y + off, size };
}
