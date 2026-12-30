// A design as the designer's form sends it: what is drawn, and the look's boxes. With scripts the drawing already says
// what the boxes say. Without them only the boxes changed, and the label is laid out from those here.
import { applyChoice, cleanChoice, SWITCHES, startOf, switchesOf, type LookChoice, type Switch } from '../label-looks.ts';
import { cleanTemplate, type Size, type Template } from '../label-template.ts';

/** The most letters a drawing may take up when it is sent. */
const MAX_LETTERS = 120_000;

/** The look the boxes on the form ask for, when it isn't the one the drawing was made with. */
function asked(form: FormData, was: LookChoice | undefined): LookChoice | null {
	const look = cleanChoice({ look: form.get('look') })?.look;
	if (!look) return null;
	// Another look starts with its own switches: the boxes on the form still show the last one's.
	if (look !== was?.look) return startOf(look);
	const on = Object.fromEntries((Object.keys(SWITCHES) as Switch[]).map((k) => [k, switchesOf(look).includes(k) ? form.has(`on_${k}`) : was.on[k]]));
	const now = cleanChoice({ look, on, words: form.get('words'), size: form.get('size'), hand: was.hand })!;
	return now.words === was.words && now.size === was.size && switchesOf(look).every((k) => now.on[k] === was.on[k]) ? null : now;
}

/**
 * Reads the design from the form.
 * @param form What was sent.
 * @param size The label it is for.
 * @returns The design, or what was wrong in words.
 */
export function postedTemplate(form: FormData, size: Size): { template: Template } | { error: string } {
	const text = String(form.get('template') ?? '');
	if (text.length > MAX_LETTERS) return { error: 'That design is too big to save.' };
	try {
		const t = cleanTemplate(JSON.parse(text || '{}'), size), choice = asked(form, t.from);
		return { template: choice ? applyChoice(t, size, choice) : t };
	} catch {
		return { error: 'The design didn’t arrive in one piece. Try again.' };
	}
}
