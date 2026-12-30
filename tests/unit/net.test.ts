// An address an administrator typed never reaches the cloud's metadata service or a link-local
// address, whatever form it is written in; your own network stays allowed.
import { describe, expect, it } from 'vitest';
import { insideProblem, metadataAddress, nearHost } from '../../src/plugins/net';

describe('outgoing addresses', () => {
	it('refuses the metadata service and link-local addresses in every written form', async () => {
		for (const ip of ['169.254.169.254', '::ffff:169.254.169.254', '100.100.100.200', 'fe80::1', 'fd00:ec2::254', '0.0.0.0', '::']) expect(metadataAddress(ip), ip).toBe(true);
		for (const h of ['169.254.169.254', '[fe80::1]', 'metadata.google.internal', 'METADATA.google.internal.', 'metadata']) expect(await insideProblem(h), h).toBeTruthy();
	});
	it('lets your own network and public addresses through', async () => {
		for (const ip of ['10.0.0.5', '192.168.1.10', '127.0.0.1', '8.8.8.8', '172.20.0.3', '::1']) expect(metadataAddress(ip), ip).toBe(false);
		for (const h of ['10.0.0.5', '192.168.1.10', '127.0.0.1', '8.8.8.8']) expect(await insideProblem(h), h).toBeNull();
	});
	it('near is this machine or your own network; a public name or address is not', () => {
		for (const h of ['localhost', '127.0.0.1', '[::1]', '10.1.2.3', '192.168.0.2', '172.16.0.1', '172.31.9.9', 'ollama']) expect(nearHost(h), h).toBe(true);
		for (const h of ['172.32.0.1', '8.8.8.8', 'api.example.com', '172.15.0.1']) expect(nearHost(h), h).toBe(false);
	});
});
