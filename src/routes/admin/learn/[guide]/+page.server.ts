import { error } from '@sveltejs/kit';
import { GUIDES } from '$lib/guides';
import { guideOf } from '$lib/server/guides';

/**
 * One guide of src/lib/guides.
 * @throws error(404) when there is no such guide.
 */
export const load = async ({ params }) => {
	const guide = guideOf(params.guide);
	if (!guide) error(404, 'There is no such guide.');
	const i = GUIDES.findIndex((g) => g.id === guide.id), next = GUIDES[i + 1];
	return { guide, next: next ? { id: next.id, label: next.label } : null };
};
