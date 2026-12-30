// Moving the keyboard to what just appeared.

/** Svelte action: move focus to this element when it mounts (error summaries, success notices). */
export function focusOnMount(node: HTMLElement) {
	if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1');
	node.focus();
}
