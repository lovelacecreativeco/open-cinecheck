import { describe, expect, it } from 'vitest';
import { folderName, ranges, readValues } from '../../src/plugins/mailbox/imap';
import { answerOnly, fileNameOf, firstWords, headers, headerWords, htmlWords, ids, letters, partsOf, people, subjectOf, unwrap, wordsOf, wordsPart } from '../../src/plugins/mailbox/mime';

describe('what a mail server says', () => {
	it('is read into values, bytes and all', () => {
		expect(readValues(['12 FETCH (UID 7 FLAGS (\\Seen) BODY[HEADER.FIELDS (FROM TO)] ', Buffer.from('From: a'), ' X NIL "a \\"b\\" (c")'])).toEqual(
			['12', 'FETCH', ['UID', '7', 'FLAGS', ['\\Seen'], 'BODY[HEADER.FIELDS (FROM TO)]', Buffer.from('From: a'), 'X', null, 'a "b" (c']]);
		expect(readValues([')))((('])).toEqual([[[[]]]]);
	});
	it('asks about many emails in few letters', () => {
		expect(ranges([5, 1, 2, 3, 9, 9])).toBe('1:3,5,9');
	});
	it('reads folder names in other letters', () => {
		expect(folderName('Entw&APw-rfe')).toBe('Entwürfe');
		expect(folderName('A &- B')).toBe('A & B');
		expect(folderName('&ZeVnLIqe-')).toBe('日本語');
	});
});

describe('an email', () => {
	it('has a subject and people in any letters', () => {
		expect(headerWords('=?UTF-8?B?w6nDqQ==?= x')).toBe('éé x');
		// One letter cut in two between two words.
		expect(headerWords('=?utf-8?Q?caf=C3?=\r\n =?utf-8?Q?=A9_bar?=')).toBe('café bar');
		expect(headerWords('=?iso-8859-1?Q?Mu=F1oz?=')).toBe('Muñoz');
		expect(subjectOf('a\u202egnp.exe')).toBe('a gnp.exe');
		expect(people('"Park, Ada" <Ada@X.org>, =?UTF-8?B?w4lt?= <e@f.g>, nobody, team: b@c.d;')).toEqual([{ name: 'Park, Ada', email: 'ada@x.org' }, { name: 'Ém', email: 'e@f.g' }, { name: '', email: 'b@c.d' }]);
		expect(ids('<a@b> junk <c@d>')).toEqual(['<a@b>', '<c@d>']);
		expect([...headers(Buffer.from('Subject: a\r\n b\r\nTo: x@y.z\r\nTo: other@y.z\r\n\r\n'))]).toEqual([['subject', 'a b'], ['to', 'x@y.z']]);
	});
	it('is taken apart: words, files and what is inside a forwarded one', () => {
		const alt: never = [['TEXT', 'PLAIN', ['CHARSET', 'utf-8'], null, null, 'QUOTED-PRINTABLE', '20', '1', null, null], ['TEXT', 'HTML', ['CHARSET', 'utf-8'], null, null, 'BASE64', '99', '2', null, null], 'ALTERNATIVE', ['BOUNDARY', 'x']] as never;
		const pdf = ['APPLICATION', 'PDF', ['NAME*', "UTF-8''Angebot%20%C3%BC.pdf"], null, null, 'BASE64', '4000', null, ['ATTACHMENT', ['FILENAME', '../../evil.pdf']], null] as never;
		const p = partsOf([alt, pdf, ['MESSAGE', 'RFC822', null, null, null, '7BIT', '500', ['env'], ['TEXT', 'PLAIN', null, null, null, '7BIT', '3', '1'], '9', null, ['ATTACHMENT', null]], 'MIXED'] as never);
		expect(p.map((x) => [x.part, x.type, x.attached, x.filename])).toEqual([['1.1', 'text/plain', false, ''], ['1.2', 'text/html', false, ''], ['2', 'application/pdf', true, '-..-evil.pdf'], ['3', 'message/rfc822', true, 'email.eml']]);
		expect(wordsPart(p)?.part).toBe('1.1');
		expect(partsOf(['APPLICATION', 'PDF', ['NAME*', "UTF-8''Angebot%20%C3%BC.pdf"], null, null, 'BASE64', '4000'] as never)[0].filename).toBe('Angebot ü.pdf');
		expect(partsOf(['TEXT', 'PLAIN', ['CHARSET', 'us-ascii'], null, null, '7BIT', '5', '1'] as never)).toMatchObject([{ part: '1', attached: false, size: 5 }]);
		expect(fileNameOf('C:\\a\\b?.txt')).toBe('C-a-b-.txt');
	});
	it('comes out of its wrapping', () => {
		expect(unwrap(Buffer.from('a=C3=A9b=\r\nc =20\r\nd'), 'quoted-printable').toString()).toBe('aébc  \r\nd');
		expect(unwrap(Buffer.from('aGVs\r\nbG8=\r\n'), 'BASE64').toString()).toBe('hello');
		expect(letters(Buffer.from([0x93, 0xe9, 0x94]), 'nonsense')).toBe('“é”');
		expect(letters(Buffer.from([0x82, 0xa0]), 'shift_jis')).toBe('あ');
	});
	it('is words, never a page: no script, no picture, and a link says where it goes', () => {
		expect(htmlWords('<head><style>p{}</style></head><p>Hi <b>Ada</b>,</p><script>alert(1)</script><p>see <a href="https://evil.example/x">www.bank.com</a><br>or <a href="https://x.org">x.org</a></p><img src="https://track.example/p.gif"><ul><li>one<li>two</ul>')).toBe('Hi Ada,\n\nsee www.bank.com (https://evil.example/x)\nor https://x.org\n\n• one\n• two');
		expect(htmlWords('<a href="javascript:alert(1)">Go</a> &lt;b&gt; &amp;amp; &#x41;&#0;')).toBe('Go <b> &amp; A');
		expect(wordsOf({ part: '1', type: 'text/plain', charset: 'utf-8', encoding: '7bit', size: 9, filename: '', attached: false, cid: '' }, Buffer.from('a\u0000b\r\nc'))).toBe('ab\nc');
	});
	it('made to be slow is read as fast as any', () => {
		const t = Date.now();
		for (const bad of ['<a href="https://x">', '<a href="https://x">y</a>', '<', '<a ', '&#x', '<!--', ' \n', '<li>']) htmlWords(bad.repeat(Math.floor(1_000_000 / bad.length)));
		answerOnly('> a\n'.repeat(40_000) + 'x'); answerOnly('On \n'.repeat(25_000)); headerWords('=?a?q?b?='.repeat(500)); people('"<,('.repeat(5000));
		expect(Date.now() - t).toBeLessThan(4000);
	});
	it('is told apart from the earlier ones it carries', () => {
		expect(answerOnly('Yes please.\n\nOn Fri, Dec 25, 2026 at 9:00 AM Ada Park <ada@x.org>\nwrote:\n> Shall I?')).toEqual({ said: 'Yes please.', before: 'On Fri, Dec 25, 2026 at 9:00 AM Ada Park <ada@x.org>\nwrote:\n> Shall I?' });
		expect(answerOnly('Fine\n\nFrom: Ada\nSent: Friday\nSubject: x\n\nold').said).toBe('Fine');
		expect(answerOnly('> only a quote').said).toBe('> only a quote');
		expect(answerOnly('On Friday we wrote: a list').before).toBe('');
		expect(firstWords('Hello   there\nhttps://x.org/abc\n-------\n> old')).toBe('Hello there');
	});
});
