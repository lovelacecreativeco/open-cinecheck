// "Find a setting" on Settings: the core's own pages with what is on them, and how typed words are matched. Pure. The
// plugins' settings and pages are added by the server (find-setting.ts in $lib/server), which knows what is installed.

/** One thing a search can find: where it is, what it is called there, and other words people type for it. */
export interface Findable {
	/** Its name as it stands on its page. */
	label: string;
	/** The page it is on, in words: "Email", "Holds and strikes". */
	where: string;
	/** Its address, with the part of the page after a `#` when that part has one. */
	href: string;
	/** What else somebody might call it. Never shown. */
	words?: string;
	/** The permission its page needs. */
	perm: string;
}

const on = (where: string, href: string, perm: string, rows: [label: string, words?: string][]): Findable[] => [
	{ label: where, where: 'Settings', href, perm },
	...rows.map(([label, words]) => ({ label, where, href, words, perm }))
];

/** What is on the program's own settings pages. A test checks that each page is there. */
export const CORE_SETTINGS: readonly Findable[] = [
	...on(
		'General', '/admin/settings/general', 'settings.see',
		[
			['Name', 'program business school title'], ['Logo', 'picture image brand'], ['Time zone', 'clock hour date local'],
			['Words', 'wording terms rename call student customer borrower rental checkout loan']
		]
	),
	...on(
		'Home page', '/admin/settings/home', 'settings.see',
		[
			['Headline', 'front public welcome landing'], ['Photo', 'picture hero image'], ['Notice', 'closed holiday announcement banner'],
			['Address, phone and email', 'contact find us'], ['How it works', 'steps']
		]
	),
	...on('Colors', '/admin/settings/colors', 'settings.see', [['Main color', 'theme brand accent palette dark light']]),
	...on('Custom fields', '/admin/settings/fields', 'settings.see', [['Add a field', 'department extra own column detail question']]),
	...on('Locations', '/admin/settings/locations', 'settings.see', [['Walking order', 'shelf cage room place where lives pull list']]),
	...on('Pictures from links', '/admin/settings/pictures', 'settings', [['Sites pictures may come from', 'allow allowed allowlist whitelist domain url link image photo import csv spreadsheet'], ['Pictures not fetched', 'failed missing broken image']]),
	...on('System status', '/admin/settings/status', 'settings', [['Background jobs', 'working broken health running version trouble'], ['Slow pages', 'speed performance']]),
	{ label: 'Theme', where: 'Your account', href: '/admin/me#theme-pick', words: 'dark light mode night look screen', perm: 'settings.see' },
	...on(
		'Backup', '/admin/settings/backups', 'settings.see',
		[['Download a backup', 'copy save export restore'], ['A copy every night', 'automatic nightly disk'], ['Server key', 'secret encryption']]
	),
	...on('Activity', '/admin/settings/activity', 'settings', [['Who changed what', 'log history audit trail sign-ins']]),
	...on('What is kept', '/admin/settings/keep', 'settings', [['How long', 'delete old records remove clean up privacy retention erase forget emails activity people data']]),
	...on(
		'People', '/admin/settings/people', 'settings.see',
		[['Add someone who runs the counter', 'staff user account invite worker employee'], ['Passwords', 'reset forgot sign in link'], ['Sign out other devices', 'lost phone stolen session']]
	),
	...on('Roles', '/admin/settings/roles', 'staff', [['What each person may do', 'permission access rights allow']]),
	...on('Rules', '/admin/settings/rules', 'settings.see', [
		['Longest checkout', 'days limit how long loan period'], ['Notice before pickup', 'hours lead time'], ['How far ahead', 'advance future'], ['Time between bookings', 'gap buffer turnaround'],
		['Most items on one checkout', 'limit maximum count'], ['Most of one model', 'limit maximum'], ['Ask for notice at the counter too', 'walk-in'], [
			'Who may borrow what', 'only lent to group class restrict allowed not everyone seniors'
		], ['Try a checkout', 'test why refused']
	]),
	...on(
		'Email', '/admin/settings/email', 'settings',
		[['How email is sent', 'smtp postmark emailit gmail outlook server provider'], ['Send a test', 'check'], ['Recent email', 'log sent failed waiting']]
	),
	...on('Automatic emails', '/admin/settings/email/automatic', 'settings', [['Turn an email on or off', 'notice reminder receipt confirmation template wording message']]),
	...on('Documents', '/admin/settings/documents', 'settings', [['Letterhead', 'address header pdf paper'], ['Group gear on lists and invoices', 'department category order sort']]),
	...on('All plugins', '/admin/settings/plugins', 'settings.see', [['Install a plugin', 'feature add-on extension turn on']]),
	...on('Set-up guide', '/admin/settings/guide', 'settings.see', [['Start again with the questions', 'wizard help first']])
];

const plain = (t: string) => t.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, '');
const parts = (t: string) => plain(t).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Little words that say nothing about which setting is meant. */
const SMALL = new Set(['a', 'an', 'and', 'the', 'to', 'of', 'for', 'in', 'on', 'my', 'is', 'do', 'i', 'how', 'where', 'change', 'set', 'setting', 'settings']);

/**
 * What a search finds: every typed word starts a word of the thing's name, its page or its other words. Names first.
 * @param rows What there is to find.
 * @param typed What was typed. Only small words, or none: everything typed counts.
 * @returns The matches, best first, in the list's own order when they are as good.
 */
export function findSettings<T extends Pick<Findable, 'label' | 'where' | 'words'>>(rows: readonly T[], typed: string): T[] {
	const all = parts(typed), want = all.some((w) => !SMALL.has(w)) ? all.filter((w) => !SMALL.has(w)) : all;
	if (!want.length) return [];
	// "reminders" finds "reminder": an s at the end is let go on the typed side, and a start is enough on the other.
	const stem = (w: string) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);
	return rows
		.map((r, i) => {
			const name = parts(r.label), page = parts(r.where), other = parts(r.words ?? '');
			let score = 0;
			for (const w of want.map(stem)) {
				if (name.some((x) => x.startsWith(w))) score += name[0]?.startsWith(w) ? 5 : 4;
				else if (page.some((x) => x.startsWith(w))) score += 2;
				else if (other.some((x) => x.startsWith(w))) score += 1;
				else return null;
			}
			return { r, i, score: score / want.length };
		})
		.filter((x) => x !== null)
		.sort((a, b) => b.score - a.score || a.i - b.i)
		.map((x) => x.r);
}
