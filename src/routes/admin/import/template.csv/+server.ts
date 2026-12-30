import { requirePerm } from '$lib/server/roles';

/**
 * An example file for the simple gear import.
 * @throws error(403) without `settings`.
 */
export const GET = async ({ locals }) => {
	requirePerm(locals, 'settings');
	return new Response('name,category,serial,quantity,kit\nCamcorder,Cameras,SN-0001,1,\nTripod,Grip,,4,\nCamcorder,Cameras,SN-0002,1,Camera kit 1\nTripod,Grip,,1,Camera kit 1\n', {
		headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="gear-template.csv"' }
	});
};
