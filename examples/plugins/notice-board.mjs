// An example plugin to upload (src/lib/plugin-api.md, "Write your own"). A board of short notices for staff: post one,
// read them, take one down. One file, no imports: the page is data ("blocks") that CineCheck draws itself.
// Upload it under Settings → Plugins (the server needs PLUGIN_UPLOADS=on), then press Install.

const FOR = ['Everyone', 'Administrators', 'Student workers'];

export default {
	id: 'notice-board',
	name: 'Notice board',
	description: 'Short notices for everyone on staff: what’s broken, who’s out, what changed.',
	version: 2,
	category: 'Other',
	icon: 'info',
	adds: ['A Notice board page in the menu', 'Post and take down notices'],
	// Tables start with p_<id>_ (dashes become underscores). SQLite and Postgres differ only in the id column.
	migrations: [
		{
			name: '001_notes',
			sql: `CREATE TABLE p_notice_board_notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', staff_id INTEGER, created_at TEXT NOT NULL)`,
			postgres: `CREATE TABLE p_notice_board_notes (id SERIAL PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', staff_id INTEGER, created_at TEXT NOT NULL)`
		},
		// A later migration: added to the end, never edited. It runs when the new file is uploaded (or at start).
		{ name: '002_for', sql: `ALTER TABLE p_notice_board_notes ADD COLUMN for_whom TEXT NOT NULL DEFAULT 'Everyone'` }
	],
	menu: [{ label: 'Notice board', href: '/p/notice-board' }],
	pages: {
		'': {
			async load(ctx) {
				const notes = await ctx.db.all(
					`SELECT n.id, n.title, n.body, n.for_whom, n.created_at, coalesce(s.name, '') AS who
					 FROM p_notice_board_notes n LEFT JOIN staff s ON s.id = n.staff_id ORDER BY n.created_at DESC LIMIT 50`
				);
				const when = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: ctx.zone });
				return {
					title: 'Notice board',
					intro: 'Short notices for everyone on staff.',
					blocks: [
						{
							type: 'form', id: 'post', title: 'Post a notice', action: 'post', submit: 'Post it',
							fields: [
								{ name: 'title', label: 'Headline', type: 'text', required: true, hint: 'One line, like “Projector in Room 2 is out”.' },
								{ name: 'body', label: 'More detail', type: 'textarea' },
								// A select's options are { value, label } (plain text works too: it is both).
								{ name: 'for_whom', label: 'Who it’s for', type: 'select', required: true, value: 'Everyone', options: FOR.map((f) => ({ value: f, label: f })) }
							]
						},
						{
							type: 'table', caption: 'Notices', columns: ['Headline', 'Detail', 'For', 'Posted'], empty: 'No notices yet.',
							rows: notes.map((n) => ({
								cells: [n.title, n.body, n.for_whom, `${when(n.created_at)}${n.who ? ` • ${n.who}` : ''}`],
								actions: [{ label: 'Take down', action: 'remove', values: { id: n.id }, confirm: `Take down “${n.title}”?`, tone: 'danger' }]
							}))
						}
					]
				};
			},
			actions: {
				async post(ctx) {
					const title = String(ctx.form.get('title') ?? '').trim().slice(0, 120);
					const body = String(ctx.form.get('body') ?? '').trim().slice(0, 1000);
					const forWhom = String(ctx.form.get('for_whom') ?? '');
					if (!title) return { ok: false, message: 'Write a headline.', errors: { title: 'Write a headline.' }, values: { title, body, for_whom: forWhom } };
					// Check a choice on the server too: a post can carry anything.
					if (!FOR.includes(forWhom)) return { ok: false, message: 'Choose who it’s for.', errors: { for_whom: 'Choose who it’s for.' }, values: { title, body } };
					await ctx.db.run('INSERT INTO p_notice_board_notes (title, body, for_whom, staff_id, created_at) VALUES (?, ?, ?, ?, ?)', title, body, forWhom, ctx.staffId, ctx.now.toISOString());
					return { ok: true, message: 'Posted.' };
				},
				async remove(ctx) {
					const r = await ctx.db.run('DELETE FROM p_notice_board_notes WHERE id = ?', Number(ctx.form.get('id')));
					return r.changes ? { ok: true, message: 'Taken down.' } : { ok: false, message: 'That notice is already gone.' };
				}
			}
		}
	}
};
