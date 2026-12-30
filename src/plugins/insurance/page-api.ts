// Insurance certificates in the API (src/lib/page-api.ts): the same buttons as the page. The paper itself is added there.
import { S } from '../../lib/api-kit.ts';
import { centsBox, dayBox, idBox, textBox, type PageApi } from '../../lib/page-api.ts';

export const pageApi: PageApi = {
	scope: 'insurance',
	scopes: [
		{ key: 'insurance:read', label: 'Read insurance certificates', hint: 'Who is covered, for how much and until when. Not the papers.', permission: 'insurance.use' },
		{ key: 'insurance:write', label: 'Add and remove insurance certificates', hint: 'Checkout may be refused without one.', permission: 'insurance.use' }
	],
	records: [
		{
			schema: 'InsuranceCertificate', word: 'certificate', table: 'p_insurance_certs', path: '/insurance-certificates', where: 't.removed_at IS NULL',
			fields: {
				holder: ['t.holder', { type: 'string', enum: ['borrower', 'company'] }], holder_id: ['t.holder_id', S.id],
				insurer: ['t.insurer', S.str], policy: ['t.policy', S.str], coverage_cents: ['t.coverage_cents', S.int],
				expires_on: ['t.expires_on', { type: 'string', format: 'date' }], added_at: ['t.added_at', S.time]
			},
			list: { op: 'listInsuranceCertificates', summary: 'List insurance certificates' }, get: { op: 'getInsuranceCertificate', summary: 'One insurance certificate' }
		}
	],
	acts: [
		{
			op: 'addInsuranceCertificate', path: '/insurance-certificates', page: '', action: 'add', summary: 'Add an insurance certificate', description: 'A borrower’s, or a CRM company’s, which covers everyone there.', answers: 'InsuranceCertificate', which: 'made',
			takes: {
				borrower_id: idBox('holder', '', false, 'b:'), company_id: idBox('holder', '', false, 'c:'),
				insurer: textBox('insurer', 120, '', true), policy: textBox('policy', 60, 'Its number.', true),
				coverage_cents: centsBox('coverage', '', true), expires_on: dayBox('expires', '', true)
			}
		},
		{
			op: 'removeInsuranceCertificate', method: 'DELETE', path: '/insurance-certificates/{id}', page: '', action: 'remove', id: 'id',
			idOf: 'The certificate.', summary: 'Remove an insurance certificate', undoes: true
		}
	]
};
