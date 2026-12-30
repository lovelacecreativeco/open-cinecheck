// A pretend way to pay online, for tests: ready at once, and it says what it was asked.
import type { PaymentRequest, Plugin } from '../src/lib/plugin-api';

/** What was asked of it, newest last. */
export const asked: PaymentRequest[] = [];
/** Turn it on like any plugin (`testpay`). */
export const testpay: Plugin = {
	id: 'testpay', name: 'Test pay', description: 'x', version: 1, migrations: [],
	payments: { label: 'Test pay', ready: () => null, start: async (_, p) => (asked.push(p), { ok: true, url: 'http://pay.test/1' }) }
};
