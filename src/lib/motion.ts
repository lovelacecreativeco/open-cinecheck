// Small motion helpers on the browser's Web Animations: nothing is left behind, nothing moves with reduced motion.
const reducedMotion = () => typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A notice that arrives after a post: a soft settle into place. */
export function pulse(node: HTMLElement) {
	if (reducedMotion() || typeof node.animate !== 'function') return;
	node.animate([{ opacity: 0.4, transform: 'scale(0.98)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
}
