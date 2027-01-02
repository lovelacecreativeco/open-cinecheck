// use:enhance, for every form of the app: sent without the page being loaded again, and the page stays where it is.
// SvelteKit 3's own goes on to the address the form posted to, as a browser would, so a save on a list somebody
// filtered would lose the filter and jump to the top. Without JavaScript the address keeps what matters (actHere).
import { enhance as kit, type SubmitFunction } from '$app/forms';
import { refreshAll } from '$app/navigation';

/** What `update()` takes. `reset: false` keeps what was typed after a save. */
type Update = Parameters<Parameters<Exclude<Awaited<ReturnType<SubmitFunction>>, void>>[0]['update']>[0];

/**
 * @param form The form.
 * @param submit As SvelteKit's own: called as the form is sent; what it returns is called with the answer.
 * @returns What Svelte calls when the form goes away.
 */
export function enhance(form: HTMLFormElement, submit?: SubmitFunction): { destroy(): void } {
	const detach = kit(async (input) => {
		const answered = await submit?.(input);
		return async (o) => {
			const update = async (w: Update = {}) => {
				// A form of another page (the left bar's, a shared one): its answer isn't this page's `form`.
				if (input.action.pathname !== location.pathname && (o.result.type === 'success' || o.result.type === 'failure')) {
					if (o.result.type !== 'success') return;
					if (w.reset !== false) HTMLFormElement.prototype.reset.call(form);
					if (w.refreshAll !== false) await refreshAll();
					return;
				}
				await o.update({ navigate: false, ...w });
			};
			if (answered) await answered({ ...o, update });
			else await update();
		};
	})(form);
	return { destroy: () => void detach?.() };
}
