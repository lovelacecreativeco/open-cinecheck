<script lang="ts">
	import { lowerLabel } from '$lib/terms';
	import { enhance } from '$lib/enhance';
	import { afterNavigate } from '$app/navigation';
	import { busy } from '$lib/busy';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import Tabs from '$lib/components/ui/Tabs.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import { PLUGIN_AUDIENCES, type PluginAudience } from '$lib/plugin-api';
	let { data, form } = $props();
	const ORDER = ['Checkout', 'Spaces', 'People', 'Reports', 'Agreements', 'Gear care', 'Other'];
	const rank = (c: string) => (ORDER.indexOf(c) + ORDER.length + 1) % (ORDER.length + 1);
	/** Plugins others build on come first in their group, installed or not: Pricing before the Stripe and PayPal
	 *  buttons that pay its invoices. */
	const BASE = ['pricing'];
	const sorted = $derived([...data.plugins].sort((a, b) =>
		Number(BASE.includes(b.id)) - Number(BASE.includes(a.id)) || Number(b.enabled) - Number(a.enabled) || rank(a.category) - rank(b.category) || a.name.localeCompare(b.name)));
	const installed = $derived(data.plugins.filter((p) => p.enabled).length);
	/** What each category is called here: by what it does for a program. */
	const GROUP_NAME: Record<string, string> = {
		Checkout: 'Checking gear out', Spaces: 'Rooms and spaces', People: 'People', Reports: 'Reports', Agreements: 'Agreements',
		'Gear care': 'Gear care', Business: 'Money: prices, invoices and payments', Connections: 'Email, sign-in and connections',
		Other: 'Other'
	};
	/** The same in a word or two, for the row of links to them. */
	const SHORT: Record<string, string> = { Checkout: 'Checkouts', Spaces: 'Spaces', Business: 'Money', Connections: 'Email and sign-in' };
	const CATS = ['Checkout', 'Spaces', 'People', 'Agreements', 'Gear care', 'Reports', 'Business', 'Connections', 'Other'];
	// The list (DESIGN.md, Lists): a search, status chips with counts, and one row a plugin under a heading per kind,
	// installed first inside each. Every filter is in the address, so it works without JavaScript and can be
	// bookmarked; with JavaScript the list also follows each key press.
	// svelte-ignore state_referenced_locally
	let q = $state(data.find.q);
	afterNavigate((n) => { if (n.type === 'popstate') q = data.find.q; });
	const show = $derived(data.find.show);
	const aud = $derived(data.find.for);
	const AUD = Object.entries(PLUGIN_AUDIENCES) as Array<[PluginAudience, string]>;
	/** The filters as an address, with some of them changed. */
	const params = (to: { show?: string } = {}) => {
		const u = new URLSearchParams();
		if (q.trim()) u.set('q', q.trim());
		if ((to.show ?? show) !== 'all') u.set('show', to.show ?? show);
		if (aud !== 'all') u.set('for', aud);
		return u.toString();
	};
	/** Where a row's button posts: the filters stay on, without JavaScript too. */
	const post = (action: string, id: string) => `?/${action}${params() ? `&${params()}` : ''}#plugin-${id}`;
	const suits = $derived(data.plugins.filter((p) => aud === 'all' || p.bestFor.includes(aud)));
	const chips = $derived(([
		['all', 'All', suits.length], ['installed', 'Installed', suits.filter((p) => p.enabled).length],
		['not', 'Not installed', suits.filter((p) => !p.enabled).length]
	] as const).map(([k, label, count]) => ({ href: `/admin/settings/plugins${params({ show: k }) ? `?${params({ show: k })}` : ''}`, label, count, current: show === k })));
	const words = $derived(q.trim().toLowerCase().split(/\s+/).filter(Boolean));
	const fits = (p: (typeof data.plugins)[number]) =>
		// The one just installed or uninstalled stays in view with its answer, whichever chip is on.
		(show === 'all' || (show === 'installed') === !!p.enabled || (f?.of === p.id && f.which !== 'upload')) &&
		(aud === 'all' || p.bestFor.includes(aud)) &&
		words.every((w) => [p.name, p.id, p.description, GROUP_NAME[p.category] ?? p.category, ...p.adds].join(' ').toLowerCase().includes(w));
	/** Found by something its row doesn't say: the line of what it adds that has the word. */
	const why = (p: (typeof data.plugins)[number], line: string): string | undefined => {
		const unseen = words.filter((w) => !`${p.name} ${line}`.toLowerCase().includes(w));
		return unseen.length ? p.adds.find((a) => unseen.some((w) => a.toLowerCase().includes(w))) : undefined;
	};
	const allGroups = $derived(
		CATS.map((c) => ({ key: c, title: GROUP_NAME[c] ?? c, items: sorted.filter((p) => (CATS.includes(p.category) ? p.category : 'Other') === c) })).filter((g) => g.items.length)
	);
	const groups = $derived(allGroups.map((g) => ({ ...g, items: g.items.filter(fits) })).filter((g) => g.items.length));
	const shown = $derived(groups.reduce((n, g) => n + g.items.length, 0));
	const filtering = $derived(words.length > 0 || show !== 'all' || aud !== 'all');
	const gid = (key: string) => `pg-${key.replace(/\W+/g, '-')}`;
	const f = $derived(form as { which?: string; of?: string; saved?: boolean; message?: string; problems?: string[]; added?: string[]; next?: Array<{ label: string; href: string }> } | null);
	// Starter sets: this site's own kind first (a school's two, a rental house's one), the others folded away. A site of
	// another kind sees them all, open.
	const ownSets = $derived(data.kind === 'other' ? data.sets : data.sets.filter((x) => x.kind === data.kind));
	const otherSets = $derived(data.kind === 'other' ? [] : data.sets.filter((x) => x.kind !== data.kind));
	const pluginById = $derived(new Map(data.plugins.map((p) => [p.id, p])));
	/** A description's first clause or sentence, the one line its row shows ("A JSON API for other programs"); the whole
	 *  of it, with what the plugin adds and works with, is on the plugin's own page. */
	const leadOf = (d: string): string => {
		const m = /^(.{15,}?)(?::\s|\.\s)/.exec(d);
		return m && m[1].length < d.length - 10 ? `${m[1]}.` : d;
	};
	const stop = (t: string) => (/[.!?]$/.test(t.trim()) ? t : `${t.trim()}.`);
</script>

<svelte:head><title>Plugins • {data.program.name}</title></svelte:head>

<PageHeader title="Plugins" crumbs={[{ href: '/admin/settings', label: 'Settings' }]} subtitle="Install a feature with one press. Uninstalling keeps its records.{data.isAdmin ? '' : ' Only an administrator can install or remove plugins.'}" />

{#snippet setItem(set: (typeof data.sets)[number], primary: boolean)}
	{@const members = set.plugins.map((id) => pluginById.get(id)).filter((p) => !!p)}
	{@const off = members.filter((p) => !p.enabled)}
	<li class="set">
		<div class="set-what">
			<h3>{set.name}</h3>
			<p class="muted">{set.line}</p>
			<p class="set-list"><span class="sr-only">Its plugins:</span>{#each members as p, i (p.id)}<a href="#plugin-{p.id}">{p.name}</a>{#if p.enabled}<span class="on-word">{' '}<Icon name="check" /><span class="sr-only">(installed)</span></span>{/if}{i < members.length - 1 ? ', ' : ''}{/each}</p>
		</div>
		{#if off.length}
			<form method="POST" action="?/installSet#sets" use:enhance={busy}>
				<input type="hidden" name="set" value={set.id} />
				<button class="btn" class:quiet={!primary}>Install {off.length === members.length ? 'all' : `the other ${off.length}`}{' '}<span class="sr-only">of the {set.name} set</span></button>
			</form>
		{:else}<p class="muted all-on">All installed</p>{/if}
	</li>
{/snippet}

<div class="flat">
{#if data.isAdmin}
	<div class="edge"><Fold id="sets" title="Start from a set" headingId="sets-h" level={2} open={installed < 3 || f?.which === 'set'} note="In one press">
		{#if f?.which === 'set' && f.message}
			<Notice tone={f.saved ? 'ok' : 'warn'} focus>
				<p>{f.message}</p>
				{#if f.added?.length}
					<form method="POST" action="?/uninstallSet#sets" use:enhance={busy} class="undo">
						{#each f.added as id (id)}<input type="hidden" name="id" value={id} />{/each}
						<button class="btn quiet">Turn these off again{' '}<span class="sr-only">({f.added.length} plugin{f.added.length === 1 ? '' : 's'})</span></button>
					</form>
				{/if}
			</Notice>
		{/if}
		{#if f?.which === 'set' && f.next?.length}<nav class="next-steps" aria-label="Next steps"><p><strong>Next</strong></p><ol>{#each f.next as n, ni (ni)}<li><a href={n.href}>{n.label}</a></li>{/each}</ol></nav>{/if}
		<ul class="sets">
			{#each ownSets as set, i (set.id)}{@render setItem(set, i === 0)}{/each}
		</ul>
		{#if otherSets.length}
			<details class="sets-other">
				<summary>Sets for other kinds of program ({otherSets.length})</summary>
				<ul class="sets">
					{#each otherSets as set (set.id)}{@render setItem(set, false)}{/each}
				</ul>
			</details>
		{/if}
		<p class="muted">Each stays its own plugin: uninstall any of them later, and the others keep working without it.</p>
	</Fold></div>
{/if}

<div class="list-bar"><div class="list-tools">
	<form method="GET" class="list-find" role="search" aria-label="Plugin search">
		<label class="visually-hidden" for="find-q">Find a plugin</label>
		<input type="search" id="find-q" name="q" bind:value={q} placeholder="Invoices, rooms, Slack…" autocomplete="off" />
		{#if show !== 'all'}<input type="hidden" name="show" value={show} />{/if}
		<label class="visually-hidden" for="find-for">Best for</label>
		<select id="find-for" name="for" value={aud} onchange={(ev) => ev.currentTarget.form?.requestSubmit()}>
			<option value="all">For any program</option>
			{#each AUD as [a, label] (a)}<option value={a}>Best for: {label}</option>{/each}
		</select>
		<button class="btn quiet nojs-only" aria-label="Find"><Icon name="search" /></button>
	</form>
	<Tabs variant="filter" label="Show" tabs={chips} />
</div></div>
<nav aria-label="Plugin groups" class="jump">
	<ul>{#each groups as g (g.key)}<li><a href="#{gid(g.key)}">{SHORT[g.key] ?? g.title} <span class="muted">{g.items.length}</span></a></li>{/each}</ul>
</nav>
<div class="edge" role="status">
	{#if filtering && !shown}<p class="none">No plugin matches{words.length ? ` “${q.trim()}”` : ''}{aud !== 'all' ? ` for ${PLUGIN_AUDIENCES[aud].toLowerCase()}` : ''}{show === 'installed' ? ' among those installed' : show === 'not' ? ' among those not installed' : ''}. Try another word, or <a href="/admin/settings/plugins" onclick={() => (q = '')}>clear the filters</a>.</p>
	{:else if filtering}<p class="muted found">{shown} of {data.plugins.length} shown. <a href="/admin/settings/plugins" onclick={() => (q = '')}>Clear the filters</a></p>{/if}
</div>
<div class="edge">
{#if f?.message && f.which !== 'upload' && f.which !== 'set' && !data.plugins.some((p) => p.id === f.of)}<Notice tone={f.saved ? 'ok' : 'error'} focus>{f.message}</Notice>{/if}

{#if data.deleted}<Notice tone="ok" focus>The plugin’s file is deleted. Its tables and records are kept.</Notice>{/if}
{#if data.missing.length}<Notice tone="warn" title={data.missing.length === 1 ? 'A plugin’s file is missing' : 'Some plugins’ files are missing'}>{data.missing.join(', ')} {data.missing.length === 1 ? 'was' : 'were'} installed, but {data.missing.length === 1 ? 'its file is' : 'their files are'} gone from <code>data/plugins</code> on the server. {data.missing.length === 1 ? 'Its' : 'Their'} records are kept: upload the file again to bring {data.missing.length === 1 ? 'it' : 'them'} back.</Notice>{/if}
</div>
{#each groups as g (g.key)}
<section class="pgroup" aria-labelledby={gid(g.key)}>
<h2 id={gid(g.key)}>{g.title}{' '}<span class="count">{#if filtering}{g.items.length} shown{:else}{g.items.filter((p) => p.enabled).length} of {g.items.length} installed{/if}</span></h2>
<ul class="plugins">
	{#each g.items as p (p.id)}
		{@const mine = f?.of === p.id && f.which !== 'upload'}
		{@const line = leadOf(p.description)}
		{@const found = why(p, line)}
		<li class="plugin" id="plugin-{p.id}" class:on={p.enabled}>
			<h3><a href="/admin/settings/plugins/{p.id}">{p.name}</a></h3>
			<div class="line"><p>{line}</p>{#if found}<p class="found-by">Adds: {stop(found)}</p>{/if}</div>
			<p class="state">
				{#if p.enabled && p.needs.length}<StatusBadge tone="warn">Needs its {lowerLabel(p.needs[0])}</StatusBadge>{:else if p.enabled}<StatusBadge tone="ok">Installed</StatusBadge>{:else if p.installedBefore}<span class="muted">Records kept</span>{/if}
				{#if p.uploaded}<StatusBadge tone="warn">Uploaded</StatusBadge>{/if}
			</p>
			<!-- A phone shows one button, the next thing to do; the rest are on the plugin's page. -->
			<div class="acts">
				{#if p.enabled && p.page}<a class="btn quiet small" href={p.page} aria-label="Open {p.name}">Open</a>{/if}
				{#if p.enabled && data.isAdmin && p.fields.length}<a class="btn quiet small" class:more={p.page && !p.needs.length} href="/admin/settings/plugins/{p.id}" aria-label="Settings for {p.name}">Settings</a>{/if}
				{#if data.isAdmin}
					<form method="POST" action={post(p.enabled ? 'uninstall' : 'install', p.id)} use:enhance={busy} class:more={p.enabled}>
						<input type="hidden" name="id" value={p.id} />
						<button class="btn quiet small" aria-label="{p.enabled ? 'Uninstall' : 'Install'} {p.name}">{p.enabled ? 'Uninstall' : 'Install'}</button>
					</form>
				{/if}
			</div>
			{#if (p.problem && !p.enabled) || (mine && f?.message)}
				<div class="said">
					{#if p.problem && !p.enabled}<Notice tone="error" title="Switched off by itself">{stop(p.problem)} Press Install to try again.</Notice>{/if}
					{#if mine && f?.which === 'uninstall' && f?.message}
						<Notice tone="warn" title="Uninstall {p.name}?" focus>
							<p>{f.message} Its records are kept, and installing it again brings everything back.</p>
							<form method="POST" action={post('uninstall', p.id)} use:enhance={busy} class="sure">
								<input type="hidden" name="id" value={p.id} /><input type="hidden" name="sure" value="yes" />
								<button class="btn danger">Uninstall anyway</button>
								<a class="btn quiet" href="/admin/settings/plugins#plugin-{p.id}">Keep it</a>
							</form>
						</Notice>
					{:else if mine && f?.message}<Notice tone={f.saved ? 'ok' : 'error'} focus>{f.message}</Notice>{/if}
				</div>
			{/if}
		</li>
	{/each}
</ul>
</section>
{/each}

<div class="edge upload"><Fold id="upload" title="Upload your own plugin" headingId="upload-h" level={2} open={f?.which === 'upload'}>
	{#if f?.which === 'upload' && f.message}<Notice tone="ok" focus>{f.message}</Notice>{/if}
	{#if f?.which === 'upload' && f.problems?.length}
		<Notice tone="error" title="That file can’t be used" focus><ul>{#each f.problems as pr (pr)}<li>{pr}</li>{/each}</ul></Notice>
	{/if}
	{#if !data.uploads.on}
		<p>Uploads are off on this server. An uploaded plugin is code that runs inside Open CineCheck with all of its rights: it can read and change every record. So whoever runs the server decides, and can turn them on; the README says how. Then administrators can upload a plugin file here.</p>
		<p class="guide-links">How to write one: <a href="/admin/settings/plugins/guide/plugins.md">read the plugin guide</a>, and <a href="/admin/settings/plugins/guide/notice-board.mjs" download>download the example plugin</a>.</p>
	{:else if !data.isAdmin}
		<p>Only an administrator can upload a plugin.</p>
	{:else}
		<Notice tone="warn" title="Only upload a plugin you trust">An uploaded plugin runs inside Open CineCheck with all of its rights: it can read and change every record, and nothing here can stop it. Its code runs the moment you press Upload, before Install and even if it is then refused. Upload only a file you wrote or have read.</Notice>
		{#if data.isAdmin}
			<form method="POST" action="?/upload" enctype="multipart/form-data">
				<Field id="plugin-file" label="Plugin file" hint="One .mjs file, at most {data.uploads.maxKb} KB, written as the plugin guide describes. A file with the same id replaces the old one.">
					{#snippet control(a)}<input type="file" name="file" accept=".mjs,text/javascript" required {...a} />{/snippet}
				</Field>
				<button class="btn">Upload</button>
			</form>
			<p class="guide-links"><a href="/admin/settings/plugins/guide/plugins.md">Read the plugin guide</a> • <a href="/admin/settings/plugins/guide/notice-board.mjs" download>Download the example plugin</a></p>
		{/if}
		{#if data.uploads.files.length}
			<p class="muted">Files on this server: {data.uploads.files.map((x) => `${x.id}.mjs (${x.kb} KB, ${x.sha})`).join(' • ')}</p>
		{/if}
	{/if}
</Fold></div>
</div>

<style>
	.next-steps { margin: var(--space-3, 0.75rem) 0; }
	.next-steps p { margin: 0 0 0.25rem; }
	.next-steps ol { margin: 0; padding-left: 1.5rem; }
	.next-steps li { padding: var(--space-1) 0; }
	.next-steps a { display: inline-block; min-height: 44px; line-height: 44px; }
	.sets-other { margin: 0 0 var(--space-3); }
	.sets-other > summary { display: inline-flex; align-items: center; min-height: var(--target); cursor: pointer; font-weight: var(--weight-semibold); }
	.sets-other[open] > summary { margin-bottom: var(--space-2); }
	.undo { margin-top: var(--space-2); }
	.edge { margin-inline: var(--edge); }
	.edge:has(> :global(#sets)) { margin-block: var(--space-3); }
	.upload { margin-top: var(--space-6); }
	.none { margin: 0 0 var(--space-3); }
	.found { margin: 0 0 var(--space-2); font-size: var(--text-meta); }
	/* On a phone its link is a thumb tall: room for it under the filters above. */
	@media (pointer: coarse), (max-width: 40rem) { .found { margin-top: var(--space-3); } }
	.list-tools > .list-find { flex-basis: 30rem; }
	.list-find select { width: auto; max-width: 15rem; padding-block: 0; }
	.jump { padding: 0 var(--edge) var(--space-2); font-size: var(--text-sm); }
	.jump ul { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 0 var(--space-4); }
	.jump a { min-height: var(--target); display: inline-flex; align-items: center; gap: var(--space-1); color: inherit; }
	.pgroup > h2 { margin: 0; padding: var(--space-1) var(--edge); min-height: var(--target); display: flex; flex-wrap: wrap; gap: 0 var(--space-2); align-items: center; background: var(--quiet); border-block: 1px solid var(--line); font-size: var(--text-md); scroll-margin-top: 4rem; }
	.count { color: var(--muted); font-weight: var(--weight-regular); font-size: var(--text-meta); }
	.plugins { list-style: none; margin: 0; padding: 0; }
	/* One row a plugin: its name over what it does, how it stands, its buttons. The widths are fixed, so the states and the
	   buttons line up down the list, whatever a row has. */
	.plugin { display: grid; grid-template: 'name state acts' auto 'line state acts' auto 'said said said' auto / minmax(0, 1fr) 10rem 16rem; column-gap: var(--space-4); align-items: center; min-height: calc(var(--target) + 0.25rem); padding: var(--space-2) var(--edge); border-bottom: 1px solid var(--line); scroll-margin-top: 4rem; }
	.plugin h3 { grid-area: name; } .line { grid-area: line; } .state { grid-area: state; } .acts { grid-area: acts; } .said { grid-area: said; }
	.plugin h3 { margin: 0; font-size: inherit; font-weight: var(--w-emph); }
	.plugin h3 a { color: inherit; text-decoration: none; }
	.plugin h3 a:hover { text-decoration: underline; text-underline-offset: 0.18em; }
	.line p, .state { margin: 0; }
	.line { color: var(--muted); }
	.plugin p { max-width: none; }
	.state { display: flex; flex-wrap: wrap; gap: var(--space-1); font-size: var(--text-meta); }
	/* What is missing can be a whole phrase: it wraps in its own column, or what the plugin does would stand one word to a line. */
	.state :global(.pill) { white-space: normal; }
	.acts { display: flex; gap: var(--space-2); white-space: nowrap; }
	.acts form { margin: 0; }
	/* Beside Open, the rest is on the plugin's page: here it shows on the row being pointed at, so a list of them isn't a wall of the same words. */
	@media (hover: hover) and (min-width: 40.01rem) {
		.acts .more { opacity: 0; transition: opacity var(--dur-fast, 120ms); }
		.plugin:is(:hover, :focus-within) .acts .more { opacity: 1; }
	}
	.said { padding-block: var(--space-2); }
	.said > :global(*) { margin-bottom: 0; }
	/* A link to a group or a plugin lands under the search bar where that stays in view (75rem, src/app.css). */
	@media (min-width: 75rem) { .pgroup > h2, .plugin { scroll-margin-top: 6rem; } }
	@media (max-width: 74.99rem) {
		.plugin { grid-template: 'name state acts' auto 'line line acts' auto 'said said said' auto / auto minmax(0, 1fr) auto; column-gap: var(--space-3); }
		.acts { justify-content: flex-end; }
		.acts .more { display: none; }
	}
	@media (max-width: 40rem) {
		/* The group headings already say where you are: the jump list only pushes the plugins down. */
		.jump { display: none; }
		.plugin h3 a { display: inline-block; padding-block: calc((var(--target) - 1lh) / 2); margin-block: calc(var(--space-2) * -1); }
		.list-find { flex-wrap: wrap; }
		.plugin { grid-template: 'name acts' auto 'line acts' auto 'state acts' auto 'said said' auto / minmax(0, 1fr) auto; }
		.state:not(:has(*)) { display: none; }
		/* Two lines are enough to choose by; its page has the rest. */
		.line > p:first-child { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
	}
	.on-word { font-size: var(--text-sm); font-weight: var(--weight-regular); color: var(--muted); }
	.sets { list-style: none; margin: 0 0 var(--space-3); padding: 0; display: grid; gap: var(--space-3); }
	.set { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); align-items: flex-start; justify-content: space-between; padding-bottom: var(--space-3); border-bottom: 1px solid var(--line); }
	.set-what { flex: 1 1 20rem; min-width: 0; }
	.set h3 { margin: 0; }
	.set p { margin: var(--space-1) 0 0; }
	.set-list { font-size: var(--text-sm); line-height: var(--space-6); }
	.set-list a { display: inline-block; }
	.all-on { margin: 0; }
	.sure { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }
	.guide-links { line-height: 2; }
	.guide-links a { padding-block: 0; margin-block: 0; }
</style>
