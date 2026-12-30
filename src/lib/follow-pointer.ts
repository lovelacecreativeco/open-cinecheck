// Dragging in a list or a grid (Home's boxes and its shortcuts) is the same three events on the handle: they are bound
// and let go of here, so a page only says what a move and the letting go mean.

/**
 * Follows the pointer that went down on a handle until it is let go, wherever it moves meanwhile.
 * @param e The press on the handle.
 * @param move Called for every move.
 * @param end Called once: true when it was let go, false when the browser took it back (a call came in, the page scrolled).
 */
export function followPointer(e: PointerEvent, move: (m: PointerEvent) => void, end: (letGo: boolean) => void): void {
	const handle = e.currentTarget as HTMLElement, done = new AbortController();
	handle.setPointerCapture(e.pointerId);
	const over = (m: PointerEvent) => { done.abort(); end(m.type === 'pointerup'); };
	handle.addEventListener('pointermove', move, { signal: done.signal });
	handle.addEventListener('pointerup', over, { signal: done.signal });
	handle.addEventListener('pointercancel', over, { signal: done.signal });
}
