import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Imap, ImapError, str } from '../../src/plugins/mailbox/imap';
import { mail, PretendMail, type Account } from '../pretend-mail';

let srv: PretendMail, ada: Account;
const way = (o: object = {}) => ({ host: '127.0.0.1', port: srv.imapPort, secure: 'none' as const, login: 'ada@example.org', pass: 'app "pass" \\ é', ...o });
beforeAll(async () => {
	srv = await new PretendMail().start();
	ada = srv.add('ada@example.org', 'app "pass" \\ é', { token: 'tok' });
	srv.put(ada, 'INBOX', mail({ from: 'Jo <jo@example.com>', to: 'ada@example.org', subject: 'Camera (for) Friday', text: 'Is it "free"? é', id: 'a1@x', file: { name: 'list.txt', type: 'text/plain', body: 'one\ntwo' } }));
	srv.put(ada, 'INBOX', mail({ from: 'Sam <sam@example.com>', to: 'ada@example.org', subject: 'Second', text: 'Two', id: 'a2@x' }), { flags: ['\\Seen'] });
});
afterAll(() => srv.stop());

describe('a connection to a mail server', () => {
	it('signs in with a password in any letters, or with a key from a sign-in service', async () => {
		const c = await Imap.open(way()); expect(c.alive).toBe(true); expect(c.can.has('MOVE')).toBe(true); await c.close(); expect(c.alive).toBe(false);
		const t = await Imap.open(way({ pass: undefined, token: 'tok' })); await t.close();
	});
	it('says a refused password apart from a server that is down', async () => {
		await expect(Imap.open(way({ pass: 'wrong' }))).rejects.toMatchObject({ kind: 'auth' });
		await expect(Imap.open(way({ pass: undefined, token: 'old' }))).rejects.toMatchObject({ kind: 'auth' });
		await expect(Imap.open(way({ port: 1 }))).rejects.toMatchObject({ kind: 'net', message: 'Nothing answers on that port. Check the server’s name and port.' });
	});
	it('never signs in over a connection that should have been protected', async () => {
		await expect(Imap.open(way({ secure: 'starttls' }))).rejects.toThrow('doesn’t offer a protected connection');
		await expect(Imap.open(way({ secure: 'tls' }))).rejects.toBeInstanceOf(ImapError);
		expect(srv.asked[srv.asked.length - 1]).not.toBe('LOGIN');
	});
	it('reads folders, emails and their pieces', async () => {
		const c = await Imap.open(way());
		expect((await c.folders()).find((f) => f.path === 'Sent Messages')?.marks).toEqual(['\\sent']);
		expect(await c.open('INBOX')).toEqual({ count: 2, next: 3, valid: 7 });
		expect(await c.search(['UNSEEN'])).toEqual([1]);
		const got = await c.fetch([1, 2], 'FLAGS RFC822.SIZE BODYSTRUCTURE BODY.PEEK[HEADER.FIELDS (SUBJECT)] BODY.PEEK[1.1]');
		expect(got.size).toBe(2);
		expect(str(got.get(1)!.get('BODY[HEADER.FIELDS (SUBJECT)]'))).toBe('Subject: Camera (for) Friday\r\n\r\n');
		expect(str((await c.fetch([1], 'BODY.PEEK[1]')).get(1)!.get('BODY[1]')).trim()).toBe('Is it "free"? é');
		await expect(c.open('Nowhere')).rejects.toMatchObject({ kind: 'refused' });
		await c.close();
	});
	it('marks, moves and adds', async () => {
		const c = await Imap.open(way());
		await c.open('INBOX');
		await c.mark([1], ['\\Flagged', '\\Seen'], true); await c.mark([1], ['\\Seen'], false);
		expect([...ada.folders.get('INBOX')!.mails[0].flags]).toEqual(['\\Flagged']);
		await c.move([2], 'Archive');
		expect(ada.folders.get('Archive')!.mails).toHaveLength(1);
		const uid = await c.add('Drafts', Buffer.from('Subject: é\r\n\r\nx'), ['\\Draft']);
		expect(uid).toBe(1);
		await c.open('Drafts'); await c.drop([1]);
		expect(ada.folders.get('Drafts')!.mails).toHaveLength(0);
		// Questions asked at once wait for each other.
		const [a, b] = await Promise.all([c.search(['ALL']), c.folders()]);
		expect([a, b.length]).toEqual([[], 7]);
		await c.close();
	});
	it('gives up when it is cut off, whatever was asked', async () => {
		const c = await Imap.open(way());
		srv.cut();
		await expect(c.folders()).rejects.toMatchObject({ kind: 'net' });
		expect(c.alive).toBe(false);
	});
});
