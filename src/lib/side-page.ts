// A page that slides in over the one somebody is on, so they can look at a cart without leaving the gear (SidePage.svelte
// draws it, the layout has it on every page). It is the same page that its address opens: without JavaScript, or opened in
// another tab, that is what somebody gets. Back closes it.
import { goto } from '$app/navigation';
import { page } from '$app/state';

/** The page that is over this one: its address in this program, and what stands on top of it. */
export interface Side { href: string; title: string }

/** Slides a page in over this one. A second one takes the first one's place. */
export const openSide = (side: Side): Promise<void> => goto('', { shallow: true, replace: !!page.state.side, state: { side } });

/**
 * For `onclick` on a link: slides its page in instead of going there. A press with a key held, and a link to the page
 * somebody is on already, do what links do.
 * @param title What stands on top of it.
 */
export const sideways = (title: string) => (e: MouseEvent & { currentTarget: HTMLAnchorElement }) => {
	const to = new URL(e.currentTarget.href);
	if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || to.pathname === location.pathname) return;
	e.preventDefault();
	void openSide({ href: to.pathname + to.search, title });
};
