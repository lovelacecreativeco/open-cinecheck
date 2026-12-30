// A mail server on this computer that keeps what it is sent, for the specs that read an email.
import { createServer, type AddressInfo } from 'node:net';

/** Starts one. `mails` holds each email as it came, headers and all; `port` is what to type under Settings → Email. */
export async function mailCatcher(): Promise<{ mails: string[]; port: number; close: () => Promise<void> }> {
	const mails: string[] = [];
	const server = createServer((c) => {
		let data = false, msg = '';
		c.write('220 catcher\r\n');
		c.on('data', (d) => {
			for (const line of d.toString('utf8').split('\r\n')) {
				if (data) {
					if (line !== '.') { msg += `${line}\n`; continue; }
					data = false; mails.push(msg); msg = ''; c.write('250 queued\r\n');
				} else if (/^(EHLO|HELO)/i.test(line)) c.write('250-catcher\r\n250 OK\r\n');
				else if (/^DATA/i.test(line)) { data = true; c.write('354 go\r\n'); }
				else if (/^QUIT/i.test(line)) c.end('221 bye\r\n');
				else if (line) c.write('250 OK\r\n');
			}
		});
	});
	await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
	return { mails, port: (server.address() as AddressInfo).port, close: () => new Promise((ok) => server.close(() => ok())) };
}
