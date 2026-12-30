// Long work lets others go first. This program answers everybody from one thread: whatever runs without a pause holds up
// every other page. Work that can be long calls `breathe` as it goes, which costs nothing until a moment has passed.

/** The longest anything runs before others are let in, in milliseconds. */
const TURN_MS = 15;
let turn = 0;

/** Lets waiting requests go first when this turn has lasted long enough. */
export async function breathe(): Promise<void> {
	if (performance.now() - turn < TURN_MS) return;
	await new Promise((go) => setImmediate(go));
	turn = performance.now();
}
