// How a piece of work answers whoever asked: done, or a plain sentence saying why not. One shape each, so a page, the
// API and a workflow read them alike.

/** Yes, or no with why. */
export type Decision = { ok: true } | { ok: false; message: string };
/** Done or not, each with what to say. */
export type Answer = { ok: true; message: string } | { ok: false; message: string };
/** What was saved, or the box that is wrong and why. */
export type Saved = { ok: true; id: number } | { ok: false; field: string; message: string };

/** What a plugin's page answers to a post: shown on the form it came from (`_form`), or at the top of the page. */
export type BlockAnswer = {
	ok?: boolean; message?: string; errors?: Record<string, string>; values?: Record<string, string>; _form?: string;
	action?: { label: string; href: string; print?: boolean };
	reveal?: { label: string; value: string; hint?: string; /** The same thing for a phone's camera. */ qr?: { path: string; n: number } }
} | null;
