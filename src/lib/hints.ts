// How a field's hint shows (DESIGN.md, Hints): "Optional." moves into the label as "(optional)"; a hint of a few words
// stays on screen under the label; a longer one goes behind an ⓘ button beside it, so forms read as labels and boxes.
// Plain data, no server code; Field, Blocks forms and plugin settings all use it.

/** Hints this long or shorter stay on screen ("At least 10 characters."). */
export const SHORT_HINT = 28;

/** How a field's hint is shown: on screen, or behind the ⓘ. */
export interface HintPlan {
	/** The hint said the field is optional. */
	optional: boolean;
	/** What is left to say, or '' for nothing. */
	text: string;
	/** Show `text` behind the ⓘ button rather than on screen. */
	tip: boolean;
}

/** `keep`: a rule a person needs while typing stays on screen whatever its length. */
export function planHint(hint: string | undefined | null, keep = false): HintPlan {
	const raw = (hint ?? '').trim();
	const m = raw.match(/^optional(?:[.:,;]|\s*[–—-])?\s*/i);
	const optional = !!m && (m[0].length === raw.length || /[.:,;–—-]\s*$/.test(m[0]) || /^optional\s*$/i.test(raw));
	const text = optional ? raw.slice(m![0].length).trim() : raw;
	return { optional, text, tip: !!text && !keep && text.length > SHORT_HINT };
}
