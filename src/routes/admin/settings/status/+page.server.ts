import { requirePerm } from '$lib/server/roles';
import { systemStatus } from '$lib/server/status';

/**
 * The checks on System status: jobs, email, backups, disk and the rest.
 * @throws error(403) without `settings`.
 */
export const load = async ({ locals }) => {
	requirePerm(locals, 'settings');
	return { checks: await systemStatus() };
};
