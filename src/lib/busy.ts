// use:enhance={busy}: while a form's post is in flight its buttons are disabled and the form is aria-busy, so a
// double click can't make two checkouts or import a file twice. The form data, with the button pressed, is
// already taken when this runs. A button with `data-busy` shows those words while it waits. Without JavaScript the server's post/redirect/get pattern does the same job.
import type { SubmitFunction } from '@sveltejs/kit';

// A form that shows saved settings (data-keep) is not reset after a successful save: a reset would put every
// tick, radio and select back to its first state, and the next Save would store that.
/**
 * For `use:enhance`: the form's buttons rest while its post is on the way, so a second press doesn't send it twice. A
 * form with `data-keep` keeps what was typed; a button with `data-busy` says that text while it waits.
 * @param o The form being sent.
 * @returns What `use:enhance` calls when the answer is there: it shows it, then wakes the buttons.
 */
export const busy: SubmitFunction = ({ formElement }) => {
	const keep = formElement.hasAttribute('data-keep');
	const buttons = [...formElement.elements].filter((b): b is HTMLButtonElement => b instanceof HTMLButtonElement && !b.disabled);
	for (const b of buttons) b.disabled = true;
	formElement.setAttribute('aria-busy', 'true');
	// A button with data-busy="Checking the file…" says so while it waits (a long check otherwise only turns gray).
	const said = buttons.filter((b) => b.dataset.busy).map((b) => [b, b.innerHTML] as const);
	for (const [b] of said) b.textContent = b.dataset.busy!;
	return async ({ update, result }) => {
		try {
			await update({ reset: !keep });
			// A kept form still empties its secret boxes and file boxes after a save, so they read as "saved, leave empty to
			// keep it" again.
			if (keep && result.type === 'success' && formElement.isConnected)
				for (const i of formElement.querySelectorAll<HTMLInputElement>('input[type="password"], input[type="file"]')) i.value = '';
		} finally {
			for (const [b, html] of said) if (b.isConnected) b.innerHTML = html;
			for (const b of buttons) b.disabled = false;
			formElement.removeAttribute('aria-busy');
		}
	};
};
