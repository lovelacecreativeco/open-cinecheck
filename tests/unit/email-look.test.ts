// How an email looks: the words are never changed, a link that stands alone is a button, nothing typed becomes markup,
// and the logo goes along only from an https address of the program's own.
import { afterEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, useStore } from '../../src/lib/server/db';
import { deliver, emailHtml } from '../../src/lib/server/email';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import type { OutgoingEmail, Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

const was = process.env.ORIGIN;
afterEach(() => { if (was === undefined) delete process.env.ORIGIN; else process.env.ORIGIN = was; });

describe('how an email looks', () => {
	it('a button only for a link that stands alone, with its address under it; nothing typed becomes markup', () => {
		const h = emailHtml('Room <b>', 'Hi "Ada" <i>,\n\nSee https://a.example/x?a=1&b=2 today.\n\nhttps://a.example/sign?t="><script>\n\nhttps://a.example/sign?k=1&t=2', { accent: '#ffe100', logo: { url: 'https://a.example/logo?v="', alt: '' } });
		expect(h).not.toContain('<script>');
		expect(h).not.toContain('<i>');
		expect(h.match(/class="go"/g)).toHaveLength(1);
		expect(h).toContain('<a class="go" href="https://a.example/sign?k=1&#38;t=2">Open the page</a></p><p class="small">https://a.example/sign?k=1&#38;t=2</p>');
		expect(h).toContain('alt="Room &#60;b&#62;" height="40">');
		expect(h).toContain('/logo?v=&#34;"');
		// Dark words on a light color; and something that isn't a color can't get into the style.
		expect(h).toContain('background:#ffe100;color:#111111');
		expect(emailHtml('R', 'x', { accent: 'red;}</style>' })).toContain('background:#1f5fd6;color:#ffffff');
		expect(emailHtml('R', 'x')).toContain('<p class="from">R</p>');
	});
	it('the logo goes along only from an https address of the program’s own, and the plain words go unchanged', async () => {
		const out: OutgoingEmail[] = [];
		const mailer: Plugin = { id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [], email: { label: 'Test', ready: () => null, async send(_c, m) { out.push(m); return { ok: true, id: '1' }; } } };
		const s = await openStore(await freshWhere('cc-look'));
		useStore(s);
		setPluginSource(() => [mailer]);
		await setEnabled('mailer', true, null, s);
		await run(sql`INSERT INTO settings (key, value) VALUES ('logo', 'data:image/png;base64,iVBORw0KGgo='), ('email_via', 'plugin:mailer'), ('email_from', 'room@example.org'), ('accent', '#0a7a3c')`, s);
		const send = async (origin: string) => { process.env.ORIGIN = origin; await deliver({ to: 'a@example.org', subject: 's', text: 'Line one\nline two', kind: 'test' }, s); return out.at(-1)!; };
		expect((await send('http://localhost:3000')).html).not.toContain('<img');
		const m = await send('https://gear.example.org/');
		expect(m.html).toContain('<img src="https://gear.example.org/logo?v=');
		expect(m.html).toContain('border-top:4px solid #0a7a3c');
		expect(m.text).toBe('Line one\nline two');
	});
});
