<script lang="ts">
	// Settings opens here: cards in groups, each leading to one page. Plain links, so it works without JavaScript.
	// A card's link carries only its name (what a screen reader reads, and what the tests click); the line under it
	// describes it, and the whole card is the link's target.
	import Icon, { iconNamed, type IconName } from '$lib/components/Icon.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import { lower } from '$lib/terms';
	import type { AreaKey } from '$lib/left-bar';
	let { data } = $props();
	const m = $derived(data.settingsMenu);
	const f = $derived(data.find);
	type Tile = { href: string; label: string; about: string; icon: IconName; /** The area it is about, when that isn't Settings itself: its icon has that color. */ area?: AreaKey; note?: string; warn?: boolean };
	type Group = { id: string; name: string; tiles: Tile[] };
	const groups = $derived<Group[]>(
		([
			{
				id: 'program', name: 'Your program',
				tiles: m.see
					? [
							{ href: '/admin/settings/guide', label: 'Set-up guide', about: 'A few questions, then what to turn on.', icon: 'star' },
							{ href: '/admin/settings/general', label: 'General', about: 'Name, logo, time zone and wording.', icon: 'settings' },
							{ href: '/admin/settings/home', label: 'Home page', about: 'What visitors see at your main address.', icon: 'doc', area: 'home' },
							{ href: '/admin/settings/colors', label: 'Colors', about: 'One main color, and two made from it.', icon: 'palette', area: 'home' },
							{ href: '/admin/settings/fields', label: 'Custom fields', about: 'More details on gear and people.', icon: 'list', area: 'resources' },
							{ href: '/admin/settings/locations', label: 'Locations', about: 'Where gear lives: a cage, a shelf, a room.', icon: 'door', area: 'resources' },
							...(m.admin ? [{ href: '/admin/settings/pictures', label: 'Pictures from links', about: 'Which sites pictures may come from.', icon: 'camera' as IconName, area: 'resources' as AreaKey }] : [])
						]
					: []
			},
			{
				id: 'running', name: 'Keep it running',
				tiles: m.see
					? [
							...(m.admin
								? [{
									href: '/admin/settings/status', label: 'System status', about: 'Is it all working?', icon: 'check' as IconName,
									note: m.trouble ? `${m.trouble} to look at` : undefined, warn: m.trouble > 0
								}]
								: []),
							{ href: '/admin/settings/backups', label: 'Backup', about: 'A copy of everything, kept somewhere else.', icon: 'archive' },
							...(m.admin
								? [
									{ href: '/admin/settings/activity', label: 'Activity', about: 'Who did what, and when.', icon: 'clock' as IconName },
									{ href: '/admin/settings/keep', label: 'What is kept', about: 'When old emails and people’s details go.', icon: 'archive' as IconName }
								]
								: [])
						]
					: []
			},
			{
				id: 'people', name: 'People and access',
				tiles: [
					...(m.see ? [{ href: '/admin/settings/people', label: 'People', about: 'Who runs the counter, and passwords.', icon: 'people' as IconName, area: 'resources' as AreaKey }] : []),
					...(m.staff ? [{ href: '/admin/settings/roles', label: 'Roles', about: 'What each person may do.', icon: 'key' as IconName, area: 'resources' as AreaKey }] : [])
				]
			},
			{
				id: 'checkouts', name: data.terms.bookings,
				tiles: [
					...(m.see ? [{ href: '/admin/settings/rules', label: 'Rules', about: 'How long, how far ahead and how much.', icon: 'safety' as IconName, area: 'operations' as AreaKey }] : []),
					...(m.admin
						? [
								{ href: '/admin/settings/email', label: 'Email', about: 'How notices reach people.', icon: 'mail' as IconName, area: 'communication' as AreaKey, note: m.email ?? undefined },
								{ href: '/admin/settings/documents', label: 'Documents', about: `Letterhead, and how ${lower(data.terms.gear)} is grouped on lists.`, icon: 'doc' as IconName, area: 'finances' as AreaKey }
							]
						: [])
				]
			},
			{
				id: 'plugins', name: 'Plugins',
				tiles: m.see ? [{ href: '/admin/settings/plugins', label: 'All plugins', about: 'Turn features on and off.', icon: 'plug', note: `${m.pluginCount.on} of ${m.pluginCount.all} on` }] : []
			}
		] as Group[]).filter((g) => g.tiles.length)
	);
	// Installed plugins with something to set, the ones waiting on setup first: one short line each, three to a row,
	// instead of a card per plugin. Plugins with nothing to set are on All plugins.
	const setup = $derived(m.see ? [...m.plugins.filter((p) => p.needs), ...m.plugins.filter((p) => !p.needs && p.settings > 0)] : []);
	const quiet = $derived(m.see ? m.plugins.filter((p) => !p.needs && p.settings === 0).length : 0);
</script>

<svelte:head><title>Settings • {data.program.name}</title></svelte:head>

<PageHeader title="Settings" />

<form method="GET" role="search" class="find">
	<label class="visually-hidden" for="find-setting">Find a setting</label>
	<input type="search" id="find-setting" name="find" maxlength="100" defaultValue={f.typed} placeholder="Find a setting" autocomplete="off" />
	<button class="btn quiet">Find</button>
</form>
{#if f.typed}
	<section class="hits" aria-labelledby="hits-h">
		<h2 id="hits-h" aria-live="polite">{f.all ? `${f.all} for “${f.typed}”` : `Nothing found for “${f.typed}”`}</h2>
		{#if f.found.length}
			<ul class="plist">
				{#each f.found as h, i (i)}<li><a href={h.href}>{h.label}</a><span class="where">{h.where}</span></li>{/each}
			</ul>
			{#if f.all > f.found.length}<p class="hint more">These are the {f.found.length} closest. Type another word to narrow it down.</p>{/if}
		{:else}
			<p>Try one word, like “email” or “late”. Only installed plugins are looked through: <a href="/admin/settings/plugins">All plugins</a> has the rest.</p>
		{/if}
		<p><a href="/admin/settings">Show all settings</a></p>
	</section>
{/if}

<nav aria-label="Settings" class="groups">
	{#each groups as g (g.id)}
		<section aria-labelledby="sg-{g.id}">
			<h2 id="sg-{g.id}" class="group-name">{g.name}</h2>
			<ul class="ways">
				{#each g.tiles as t, i (t.href)}
					<li class="way">
						<span class="mark area-{t.area ?? 'settings'}"><Icon name={t.icon} /></span>
						<span class="words">
							<a href={t.href} aria-describedby="sg-{g.id}-{i}">{t.label}</a>
							<span class="about" id="sg-{g.id}-{i}">{t.about}</span>
						</span>
						{#if t.note}<span class="note" class:warn={t.warn}>{t.note}</span>{/if}
						<span class="go" aria-hidden="true">›</span>
					</li>
				{/each}
			</ul>
		</section>
	{/each}
	{#snippet plugins(list: typeof setup)}
		<ul class="plist">
			{#each list as p (p.id)}<li><span class="dot area-{p.area}"><Icon name={iconNamed(p.icon)} /></span><a href="/admin/settings/plugins/{p.id}">{p.name}</a></li>{/each}
		</ul>
	{/snippet}
	<!-- The ones that wait for something stand under one heading that says so, not a badge each. -->
	{#if setup.some((p) => p.needs)}
		<section aria-labelledby="sg-needs">
			<h2 id="sg-needs" class="group-name">Plugins to finish setting up</h2>
			{@render plugins(setup.filter((p) => p.needs))}
		</section>
	{/if}
	{#if setup.some((p) => !p.needs)}
		<section aria-labelledby="sg-plugin-settings">
			<h2 id="sg-plugin-settings" class="group-name">Plugin settings</h2>
			{@render plugins(setup.filter((p) => !p.needs))}
			{#if quiet}<p class="hint more">{quiet} more installed {quiet === 1 ? 'plugin has' : 'plugins have'} nothing to set: <a href="/admin/settings/plugins">All plugins</a>.</p>{/if}
		</section>
	{/if}
</nav>

<style>
	.find { display: flex; gap: var(--space-2); max-width: 28rem; margin: 0 0 var(--space-6); }
	.find input { flex: 1; min-width: 0; }
	.hits { margin: 0 0 var(--space-6); }
	.hits .plist { grid-template-columns: minmax(0, 1fr); max-width: 40rem; }
	.hits .plist + p { margin-top: var(--space-3); }
	.hits h2 { margin: 0 0 var(--space-3); font-size: var(--text-base); }
	.where { font-size: var(--text-xs); color: var(--muted); text-align: right; }
	.groups { display: grid; gap: var(--space-6); }
	.group-name { margin: 0 0 var(--space-3); font-size: var(--text-xs); font-weight: var(--w-emph); color: var(--muted); }
	.ways { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 1fr)); }
	.way {
		position: relative; display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; align-items: center; gap: var(--space-3);
		min-height: 3.75rem; padding: var(--space-2) var(--space-4);
		background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius);
	}
	.way:hover { border-color: color-mix(in oklab, var(--accent) 45%, var(--line)); }
	.way:has(a:focus-visible) { outline: 3px solid var(--focus); outline-offset: 2px; }
	.mark { display: grid; place-items: center; width: 2.25rem; height: 2.25rem; border-radius: var(--radius-sm); background: var(--af); color: var(--a); }
	.words { display: grid; gap: 0.125rem; min-width: 0; }
	.words a { font-weight: var(--w-emph); color: var(--text); text-decoration: none; }
	.words a:focus-visible { outline: none; }
	/* The whole card answers the link. */
	.words a::after { content: ''; position: absolute; inset: 0; border-radius: inherit; }
	.about { font-size: var(--text-sm); color: var(--muted); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
	.way .go { grid-column: 4; }
	.note { font-size: var(--text-xs); color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
	.note.warn { color: var(--warn); font-weight: var(--w-emph); }
	.plist { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr)); background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden; }
	.plist li > :global(a) { margin-block: 0; }
	.plist li { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); min-height: var(--target); padding: 0 var(--space-4); border-bottom: 1px solid var(--line); margin-bottom: -1px; }
	.dot { flex: none; display: inline-flex; color: var(--a); }
	.dot + a { flex: 1; }
	.plist a { color: var(--text); font-weight: var(--w-ui); text-decoration: none; }
	.plist a:hover, .plist a:focus-visible { color: var(--accent-ink); text-decoration: underline; }
	.plist li:hover { background: var(--hover); }
	.more { margin: var(--space-2) 0 0; }
	.go { color: var(--muted); font-size: var(--text-lg); line-height: 1; }
</style>
