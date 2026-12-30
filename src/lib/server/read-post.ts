// Reading a plugin form's post. A post over BODY_SIZE_LIMIT is refused by the Node adapter while it is read (a 413);
// the plugin page answers that in words on the page rather than with an error page.
import { fail, type ActionFailure } from '@sveltejs/kit';
import { bodyLimitBytes, bytesWords } from '../images.ts';

/**
 * The post's fields, or a plain answer when it couldn't be read: a post over BODY_SIZE_LIMIT (several big photos at
 * once) is refused by the server before any action runs, and says so in words instead of an error page.
 * @param request The post.
 * @returns The form, or what the action answers with.
 */
export async function readPost(request: Request): Promise<FormData | ActionFailure<Record<string, unknown>>> {
	try {
		return await request.formData();
	} catch (e) {
		// The adapter's SvelteKitError(413), as it is or wrapped by the body parser (its cause).
		const err = e as { status?: unknown; message?: unknown; cause?: { status?: unknown; message?: unknown } };
		const tooBig = [err, err?.cause].some((x) => x && (Number(x.status) === 413 || /BODY_SIZE_LIMIT|exceeds limit|Payload Too Large/i.test(String(x.message ?? ''))));
		const limit = bodyLimitBytes();
		if (tooBig)
			return fail(413, {
				ok: false,
				message: `That was too much to send at once${limit ? `: everything in one form must be under ${bytesWords(limit)} together` : ''}. Send fewer or smaller files, a few at a time.`,
				_form: ''
			});
		return fail(400, { ok: false, message: 'The form didn’t arrive whole. Try again.', _form: '' });
	}
}
/** Could the form be read? If not, what came back is the answer to give. */
export const isPost = (x: FormData | ActionFailure<Record<string, unknown>>): x is FormData => x instanceof FormData;
