import { requirePerm } from '$lib/server/roles';
import { qrPath } from '$lib/server/qr';
import { scanCommands } from '$lib/server/scan-commands';

/**
 * The command card: codes that do something when they are scanned, to print and keep beside the scanner.
 * @throws error(403) without `checkin`.
 */
export const load = async ({ locals }) => {
	requirePerm(locals, 'checkin');
	return { commands: (await scanCommands()).map(({ code, label, says }) => ({ code, label, says, qr: qrPath(code) })) };
};
