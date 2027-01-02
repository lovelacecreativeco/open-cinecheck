<script lang="ts">
	// One folder of somebody's mailbox: its conversations, the newest first, to open or to tick and do something with several.
	import { untrack } from 'svelte';
	import { goto, invalidateAll } from '$app/navigation';
	import { enhance } from '$app/forms';
	import { at } from '$lib/addresses';
	import { whenText } from '$lib/format';
	import { moreId, type More as MoreRows } from '$lib/more';
	import Icon from '$lib/components/Icon.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Tabs from '$lib/components/ui/Tabs.svelte';
	import Connect from './Connect.svelte';
	import Frame from './Frame.svelte';
	import Keys from './Keys.svelte';
	type Label = { id: number; name: string; tone: string };
	type Row = { thread: string; id: number; who: string; subject: string; words: string; at: string; count: number; unread: boolean; star: boolean; files: boolean; shared: boolean; labels: Label[] };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(
		data as {
			none: boolean; ways: Array<{ id: string; label: string; problem: string | null }>; said: string | null; title: string; sent: string;
			box: { id: number; address: string; state: string; problem: string; checked: string | null };
			boxes: Array<{ id: number; address: string; stopped: boolean }>;
			folders: Array<{ id: number; kind: string; name: string; unread: number; left: number }>;
			folder: { id: number; kind: string; name: string; left: number } | null; labels: Label[]; show: string; q: string;
			label: number | null; connected: boolean; more: MoreRows; rows: Row[]
		}
	);
	const query = (o: Record<string, string>) =>
		`?${new URLSearchParams(Object.entries({ folder: String(d.folder?.id ?? ''), show: d.show, q: d.q, label: String(d.label ?? ''), ...o }).filter(([, v]) => v))}`;
	const SHOWS = $derived([['', 'All'], ['unread', 'Unread'], ['starred', 'Starred'], ...(d.folder?.kind === 'inbox' ? [['waiting', 'Not answered']] : []), ['files', 'With files']]);
	const open = (r: Row) => (d.folder?.kind === 'drafts' ? `/p/mailbox/write?draft=${r.id}` : `/p/mailbox/read?folder=${d.folder?.id}&thread=${r.thread}`);
	let picked: string[] = $state([]), search: HTMLInputElement | undefined = $state(), rows: HTMLElement | undefined = $state();
	$effect(() => { const there = new Set((d.rows ?? []).map((r) => r.thread)); untrack(() => { if (picked.some((t) => !there.has(t))) picked = picked.filter((t) => there.has(t)); }); });
	// A list that stands open keeps itself up to date; what is ticked stays ticked.
	$effect(() => { if (d.none || d.box.state !== 'on') return; const t = setInterval(() => { if (!document.hidden) void invalidateAll(); }, 60_000); return () => clearInterval(t); });
	function step(by: number) {
		const l = [...(rows?.querySelectorAll<HTMLAnchorElement>('a.open') ?? [])], now = l.indexOf(document.activeElement as HTMLAnchorElement);
		l[Math.max(0, Math.min(l.length - 1, now < 0 ? 0 : now + by))]?.focus();
	}
	const keys = [
		{ key: 'j', label: 'The next one', go: () => step(1) }, { key: 'k', label: 'The one before', go: () => step(-1) },
		{ key: 'c', label: 'Write an email', go: () => void goto(at(`/p/mailbox/write?box=${d.box.id}`)) },
		{ key: '/', label: 'Search', go: () => search?.focus() }
	];
	const NOTHING: Record<string, [string, string]> = {
		inbox: ['Nothing in the inbox', 'New email shows up here by itself.'],
		sent: ['Nothing sent yet', 'What you send, from here or from your phone, is listed here.'],
		drafts: ['No drafts', 'An email you save while writing waits here, and in your other mail programs.']
	};
</script>

{#if d.none}
	<PageHeader title="Mailboxes" subtitle="Your own email beside the work it is about. Nobody else sees it, administrators included, except what you share." />
	{#if d.said}<Notice tone="error" focus>The mailbox wasn’t connected. {d.said === 'off' ? 'That way in is switched off.' : 'Its permission wasn’t given, or the sign-in took too long. Try again.'}</Notice>{/if}
	<Connect ways={d.ways} first {form} />
{:else}
	<PageHeader title={d.title} subtitle={d.box.address}>
		{#snippet actions()}<a class="btn quiet" href={at('/p/mailbox/settings')}>Settings</a><form method="POST" action="?/check&{query({}).slice(1) || `box=${d.box.id}`}" use:enhance><button class="btn quiet"><Icon name="loop" />Check now</button></form><a class="btn" href={at(`/p/mailbox/write?box=${d.box.id}`)}><Icon name="plus" />Write</a>{/snippet}
	</PageHeader>
	{#if form?.message}<Notice tone={form.ok === false ? 'error' : 'ok'} focus>{form.message}</Notice>{:else if d.sent}<Notice tone="ok" focus>{d.sent}</Notice>{:else if d.connected}<Notice tone="ok" title="{d.box.address} is connected">The last 30 days come in first, then new email every few minutes. Only you see it.</Notice>{/if}
	<Frame box={d.box} folders={d.folders} boxes={d.boxes} current={d.folder?.id ?? 0}>
		{#if d.folder}
			<div class="over"><Tabs label="Show" variant="filter" tabs={SHOWS.map(([k, label]) => ({ href: query({ show: k }), label, current: d.show === k }))} />
				<form method="GET" role="search"><input type="hidden" name="folder" value={d.folder.id} />{#if d.show}<input type="hidden" name="show" value={d.show} />{/if}<label for="q" class="sr-only">Search {d.folder.name}</label><input type="search" id="q" name="q" value={d.q} placeholder="Search {d.folder.name}" bind:this={search} /></form></div>
			{#if d.labels.length}<div class="marks"><Tabs label="Label" variant="chips" tabs={d.labels.map((l) => ({ href: query({ label: d.label === l.id ? '' : String(l.id) }), label: l.name, current: d.label === l.id }))} /></div>{/if}
			{#if d.folder.left}<p class="muted small" aria-live="polite">{d.folder.left} older {d.folder.left === 1 ? 'email is' : 'emails are'} still coming in.</p>{/if}
			{#if d.rows.length}
				<form method="POST" action="?/do&{query({}).slice(1)}" use:enhance={() => async ({ update }) => { await update({ reset: false }); picked = []; }}>
					<div class="bulk"><label class="check"><input type="checkbox" checked={picked.length === d.rows.length} indeterminate={picked.length > 0 && picked.length < d.rows.length} onchange={(e) => (picked = e.currentTarget.checked ? d.rows.map((r) => r.thread) : [])} /><span class="sr-only">Tick all that are shown</span></label>
						<span class="muted small">{picked.length ? `${picked.length} ticked` : 'Tick some to do one thing with all of them'}</span>
						<div class="acts" class:shut={!picked.length}>
							<button class="btn quiet small" name="do" value="read">Read</button><button class="btn quiet small" name="do" value="unread">Unread</button>
							{#if d.folder.kind !== 'archive' && d.folders.some((f) => f.kind === 'archive')}<button class="btn quiet small" name="do" value="archive">Archive</button>{/if}
							{#if d.folder.kind !== 'trash' && d.folders.some((f) => f.kind === 'trash')}<button class="btn quiet small" name="do" value="trash">Trash</button>{/if}
							<span class="pair"><label class="sr-only" for="to">Folder</label><select id="to" name="to"><option value="">Move to…</option>{#each d.folders.filter((f) => f.id !== d.folder?.id && f.kind !== 'drafts' && f.kind !== 'sent') as f (f.id)}<option value={f.id}>{f.name}</option>{/each}</select><button class="btn quiet small" name="do" value="move">Move</button></span>
							{#if d.labels.length}<span class="pair"><label class="sr-only" for="label">Label</label><select id="label" name="label"><option value="">Label…</option>{#each d.labels as l (l.id)}<option value={l.id}>{l.name}</option>{/each}</select><button class="btn quiet small" name="do" value="label">Put on</button></span>{/if}
						</div></div>
					<ul class="mails" bind:this={rows}>{#each d.rows as r, i (r.thread)}<li id={moreId(i, d.more)} class:unread={r.unread}>
						<label class="check"><input type="checkbox" name="thread" value={r.thread} bind:group={picked} /><span class="sr-only">Tick {r.subject}, {r.who}</span></label>
						<a class="open" href={at(open(r))} data-sveltekit-preload-data="off">
							<span class="who">{r.who}{#if r.count > 1}<span class="muted"> {r.count}</span>{/if}{#if r.unread}<span class="sr-only">, unread</span>{/if}</span>
							<span class="what"><span class="subject">{r.subject}</span>{#each r.labels as l (l.id)}<span class="pill {l.tone}">{l.name}</span>{/each}{#if r.shared}<span class="pill">Shared</span>{/if}<span class="words muted">{r.words}</span></span>
							<span class="when muted">{#if r.star}<Icon name="star" /><span class="sr-only">Starred.</span>{' '}{/if}{#if r.files}<Icon name="doc" /><span class="sr-only">With files.</span>{' '}{/if}<time datetime={r.at}>{whenText(r.at)}</time></span>
						</a></li>{/each}</ul>
				</form>
				<ShowMore more={d.more} many="conversations" />
			{:else if d.q || d.show || d.label}<EmptyState title="Nothing fits">Nothing among what is kept here. <a href="?folder={d.folder.id}">Show everything</a></EmptyState>
			{:else}<EmptyState title={(NOTHING[d.folder.kind] ?? ['Nothing in here'])[0]}>{(NOTHING[d.folder.kind] ?? ['', 'What you move to this folder is listed here.'])[1]}</EmptyState>{/if}
			{#if d.q && d.box.state === 'on'}<form method="POST" action="?/deeper&{query({}).slice(1)}" class="deeper"><input type="hidden" name="q" value={d.q} /><p class="muted small">This looked through the emails that are listed here. Your mail service can look through the whole folder, further back and in every word.</p><button class="btn quiet">Search all of {d.folder.name} for “{d.q}”</button></form>{/if}
		{:else}<EmptyState title="Nothing read yet">{d.box.problem || 'The first emails come in within a few minutes.'}</EmptyState>{/if}
		<Keys {keys} />
	</Frame>
{/if}

<style>
	.over { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); align-items: center; justify-content: space-between; margin-bottom: var(--space-2); }
	.over > :global(nav) { min-width: 0; max-width: 100%; }
	.over form { flex: 0 1 16rem; }
	.marks { margin-bottom: var(--space-2); }
	.small { font-size: var(--text-sm); }
	.bulk { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); align-items: center; min-height: var(--control-h); padding: var(--space-1) var(--space-2); border-bottom: 1px solid var(--line); }
	.acts, .pair { display: flex; flex-wrap: wrap; gap: var(--space-1); align-items: center; }
	.acts select { width: auto; max-width: 10rem; }
	:global(.js) .acts.shut { display: none; }
	.check { display: grid; place-items: center; min-width: 1.75rem; min-height: var(--control-h); margin: 0; }
	.mails { list-style: none; margin: 0; padding: 0; }
	.mails li { display: flex; align-items: center; padding: 0 var(--space-2); border-bottom: 1px solid var(--line); }
	.mails li:hover { background: var(--hover); }
	.mails li > a.open { display: grid; grid-template-columns: 11rem minmax(0, 1fr) auto; gap: var(--space-3); align-items: center; flex: 1; min-width: 0; min-height: 2.25rem; margin: 0; padding: var(--space-1) 0; color: var(--text); text-decoration: none; }
	.who, .what { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.what .pill { margin-left: var(--space-2); }
	.words { margin-left: var(--space-2); }
	.unread .who, .unread .subject { font-weight: var(--weight-semibold); }
	.who::before { content: ''; display: inline-block; width: .45rem; height: .45rem; margin-right: var(--space-2); border-radius: var(--radius-pill); vertical-align: middle; }
	.unread .who::before { background: var(--accent); }
	.when { display: flex; gap: var(--space-2); align-items: center; font-size: var(--text-sm); white-space: nowrap; }
	.deeper { margin-top: var(--space-4); }
	@media (max-width: 47.99rem) {
		.mails li > a.open { grid-template-columns: minmax(0, 1fr) auto; gap: 0 var(--space-3); padding: var(--space-2) 0; }
		.what { grid-column: 1 / -1; grid-row: 2; white-space: normal; display: -webkit-box; -webkit-box-orient: vertical; line-clamp: 2; -webkit-line-clamp: 2; }
		.over form { flex: 1 1 100%; }
		/* The box stands beside the name, not halfway down the row. */
		.mails li { align-items: flex-start; }
		.words { margin-left: 0; }
		.subject::after { content: ' • '; font-weight: var(--weight-regular); color: var(--muted); }
	}
</style>
