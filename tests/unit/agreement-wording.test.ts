// The agreements a person signs on a fresh install fit any program: no "school work" for a rental customer. An
// administrator's own wording is never replaced.
import { describe, expect, it } from 'vitest';
import { openStore } from '../../src/lib/server/db';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { checkoutAgreement } from '../../src/plugins/checkout-agreement/index';
import { userAgreement } from '../../src/plugins/user-agreement/index';
import { currentText } from '../../src/plugins/agreement-kit';
import { freshWhere } from '../fresh-db';

describe('the agreements’ first wording', () => {
	it('says nothing about school on a fresh install, and keeps version 1 for what was signed on it', async () => {
		const s = await openStore(await freshWhere('agree-words'));
		setPluginSource(() => [checkoutAgreement, userAgreement]);
		await setEnabled('checkout-agreement', true, null, s);
		await setEnabled('user-agreement', true, null, s);
		const db = pluginDb(s);
		for (const t of ['p_checkout_agreement_texts', 'p_user_agreement_texts']) {
			const now = await currentText(db, t);
			expect(now.version).toBe(2);
			expect(now.body).not.toMatch(/school|student/i);
			expect((await db.all(`SELECT version FROM ${t}`)).length).toBe(2);
		}
		expect((await currentText(db, 'p_checkout_agreement_texts')).body).toContain('use it only for what it was booked for');
		expect((await currentText(db, 'p_user_agreement_texts')).body).toContain('Gear is lent to me alone.');
	});
});
