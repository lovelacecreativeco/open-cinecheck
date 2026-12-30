// A page with several forms gets one answer back: the form it is for reads it, the others don't.

/** What a form's action answered: whose it is, what is wrong by box, and what was typed. */
export interface FormAnswer { _form?: string; ok?: boolean; message?: string; errors?: Record<string, string>; values?: Record<string, string> }
/**
 * Reads the answer for one form of a page.
 * @param answer The page's answer now, asked for each time so it stays true.
 * @returns `errs(form)`: its mistakes by box, or null; `val(form, box, otherwise)`: what was typed, or what the box starts with.
 */
export const formAnswer = (answer: () => FormAnswer | null) => ({
	errs: (form: string) => { const a = answer(); return a?._form === form ? (a.errors ?? null) : null; },
	val: (form: string, box: string, otherwise = '') => { const a = answer(); return a?._form === form ? (a.values?.[box] ?? otherwise) : otherwise; }
});
