// Certifications in the API (src/lib/page-api.ts): the same buttons as the pages.
import { nullable, S } from '../../lib/api-kit.ts';
import { dayBox, idBox, textBox, wholeBox, type PageApi } from '../../lib/page-api.ts';

const day = { type: 'string', format: 'date' }, C = 'p_certifications_certs', G = 'p_certifications_grants';
export const pageApi: PageApi = {
	scope: 'certifications',
	scopes: [
		{ key: 'certifications:read', label: 'Read certifications', hint: 'Which there are, who holds them and until when.', permission: 'certifications.use' },
		{ key: 'certifications:write', label: 'Grant and revoke certifications', hint: 'Gear that needs one can go out to whoever holds it.', permission: 'certifications.use' },
		{ key: 'certifications:manage', label: 'Add certifications', hint: 'New kinds.', permission: 'certifications.admin' }
	],
	records: [
		{
			schema: 'Certification', word: 'certification', table: C, path: '/certifications',
			fields: { name: ['t.name', S.str], months: ['t.months', { ...nullable(S.int), description: 'How long it lasts. Null: for good.' }] },
			list: { op: 'listCertifications', summary: 'List certifications' }
		},
		{
			schema: 'CertificationGrant', word: 'grant', table: G, path: '/certification-grants',
			fields: {
				certification_id: ['t.cert_id', S.id], certification: [`(SELECT c.name FROM ${C} c WHERE c.id = t.cert_id)`, S.str],
				borrower_id: ['t.borrower_id', S.id], granted_on: ['t.granted_on', day], expires_on: ['t.expires_on', nullable(day)],
				note: ['t.note', S.str], revoked_at: ['t.revoked_at', nullable(S.time)]
			},
			list: {
				op: 'listCertificationGrants', summary: 'List who was granted what',
				only: {
					borrower_id: { sql: 't.borrower_id = ?', param: { type: 'integer', description: 'Only this borrower’s.' } },
					certification_id: { sql: 't.cert_id = ?', param: { type: 'integer', description: 'Only this one.' } }
				}
			}
		}
	],
	acts: [
		{
			op: 'addCertification', path: '/certifications', page: '', action: 'add', summary: 'Add a certification',
			takes: { name: textBox('name', 80, '', true), months: wholeBox('months', 1, 120, 'How long it lasts. Left out: for good.') },
			answers: 'Certification', which: 'made'
		},
		{
			op: 'grantCertification', path: '/certification-grants', page: 'borrower', action: 'grant', summary: 'Grant somebody a certification',
			takes: { borrower_id: idBox('borrower', '', true), certification_id: idBox('cert', '', true), on: dayBox('on', 'The day they passed.', true), note: textBox('note', 1000) },
			answers: 'CertificationGrant', which: 'made'
		},
		{
			op: 'revokeCertification', path: '/certification-grants/{id}/revoke', page: 'borrower', action: 'revoke', id: 'id', idOf: 'The grant.', summary: 'Revoke a certification', answers: 'CertificationGrant', undoes: true,
			fill: async (ctx, id) => ({ borrower: (await ctx.db.get<{ b: number }>(`SELECT borrower_id AS b FROM ${G} WHERE id = ?`, id ?? 0))?.b ?? 0 })
		}
	]
};
