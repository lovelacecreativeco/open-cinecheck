// Hints (DESIGN.md): "Optional." joins the label, a few words stay on screen, a longer hint goes behind an ⓘ.
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { planHint } from '../../src/lib/hints';
import FieldDemo from './fixtures/FieldDemo.svelte';

describe('planHint', () => {
	it('moves Optional into the label and keeps what follows', () => {
		expect(planHint('Optional.')).toEqual({ optional: true, text: '', tip: false });
		expect(planHint('Optional. Only the people at the counter see this.')).toEqual({ optional: true, text: 'Only the people at the counter see this.', tip: true });
		expect(planHint('Optional: a second phone.')).toEqual({ optional: true, text: 'a second phone.', tip: false });
		// A word that only starts with "optional" isn't the marker.
		expect(planHint('Optionally, a note for the borrower.').optional).toBe(false);
	});
	it('keeps a few words on screen, and a long hint too when it is a rule for typing', () => {
		expect(planHint('At least 10 characters.')).toEqual({ optional: false, text: 'At least 10 characters.', tip: false });
		expect(planHint('Pick-up and return times are shown and read in this zone.').tip).toBe(true);
		expect(planHint('Pick-up and return times are shown and read in this zone.', true).tip).toBe(false);
		expect(planHint(undefined)).toEqual({ optional: false, text: '', tip: false });
	});
});

describe('Field with a long hint', () => {
	const html = render(FieldDemo, { props: { hint: 'Optional. Choose one from the list or type a new one.' } }).body.replace(/<!--[^>]*-->/g, '');
	it('says optional in the label and puts the hint behind a button that opens it', () => {
		expect(html).toMatch(/<label[^>]*for="g"[^>]*>Group <span class="muted">\(optional\)<\/span><\/label>/);
		expect(html).toMatch(/<button type="button" class="tip-btn" popovertarget="g-tip" aria-label="More information">/);
		expect(html).toMatch(/<span popover="auto" id="g-tip" class="tip-box"><span id="g-hint">Choose one from the list or type a new one\.<\/span>/);
		// The box is still described by the hint, so a screen reader hears it with the field.
		expect(html).toMatch(/<input[^>]*aria-describedby="g-hint"/);
		expect(html).not.toContain('<p class="hint"');
	});
});
