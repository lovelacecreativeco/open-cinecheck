import { sql } from 'kysely';
import { get } from '$lib/server/db';
import { jobsHealth } from '$lib/server/jobs';
import { enabledPlugins } from '$lib/server/plugins';

// /healthz: the app answers and so does its database. /healthz?jobs, for a monitor: also whether the minute jobs run, 503
// when they stopped or one has failed for an hour. Anyone may ask, so it never says which or why (Settings → System status).
/** Whether the program is up and its database answers. For a monitor or a container’s health check. */
export const GET = async ({ url }) => {
	await get(sql`SELECT 1 AS ok`);
	if (url.searchParams.has('jobs')) {
		const j = await jobsHealth(new Set((await enabledPlugins()).map((p) => p.plugin.id)));
		if (!j.ok) return new Response('jobs', { status: 503, headers: { 'content-type': 'text/plain' } });
	}
	return new Response('ok', { headers: { 'content-type': 'text/plain' } });
};
