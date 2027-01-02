<script lang="ts">
	// One conversation: every email in it as words, the last one open. Pictures from outside are never loaded, so nobody is
	// told that it was opened.
	import { goto } from '$app/navigation';
	import { enhance } from '$app/forms';
	import { at } from '$lib/addresses';
	import { whenYearText } from '$lib/format';
	import Icon from '$lib/components/Icon.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Frame from './Frame.svelte';
	import Keys from './Keys.svelte';
	import { bytesWords } from '$lib/images';
	type Person = { name: string; email: string };
	type Mail = {
		id: number; from: string; email: string; mine: boolean; draft: boolean; to: string; full: { to: Person[]; cc: Person[]; bcc: Person[] };
		at: string; words: string; before: string; part: boolean; open: boolean; files: Array<{ part: string; name: string; size: number }>
	};
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(
		data as {
			title: string; thread: string; sent: string;
			box: { id: number; address: string; state: string; problem: string; checked: string | null };
			folders: Array<{ id: number; kind: string; name: string; unread: number; left: number }>;
			folder: { id: number; kind: string; name: string }; here: number; problem: string; before: number; star: boolean;
			labels: Array<{ id: number; name: string; tone: string; on: boolean }>; shared: Array<{ id: number; label: string }>;
			about: Array<{ key: string; label: string }>; aboutQ: string; makes: Array<{ plugin: string; key: string; label: string }>;
			mails: Mail[]
		}
	);
	const query = $derived(`box=${d.box.id}&thread=${d.thread}${d.here ? `&folder=${d.here}` : ''}`), back = $derived(at(`/p/mailbox?folder=${d.folder.id}`) ?? '');
	const last = $derived([...d.mails].reverse().find((m) => !m.draft)), write = (how: string, id: number) => at(`/p/mailbox/write?${how}=${id}`) ?? '';
	const has = (k: string) => d.folder.kind !== k && d.folders.some((f) => f.kind === k);
	let archive: HTMLButtonElement | undefined = $state(), trash: HTMLButtonElement | undefined = $state(), star: HTMLButtonElement | undefined = $state();
	const keys = $derived([
		...(last
			? [
				{ key: 'r', label: 'Reply', go: () => void goto(write('reply', last.id)) },
				{ key: 'a', label: 'Reply to all', go: () => void goto(write('all', last.id)) },
				{ key: 'f', label: 'Forward', go: () => void goto(write('forward', last.id)) }
			]
			: []),
		{ key: 's', label: 'Star', go: () => star?.click() }, { key: 'e', label: 'Archive', go: () => archive?.click() },
		{ key: '#', label: 'Trash', go: () => trash?.click() }, { key: 'u', label: 'Back to the list', go: () => void goto(back) }
	]);
	const names = (l: Person[]) => l.map((p) => (p.name ? `${p.name} <${p.email}>` : p.email)).join(', ');
	// Links in the words can be pressed; what is shown is where they go.
	const LINK = /(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]}'’])/g;
</script>

{#snippet said(text: string)}{#each text.split(LINK) as part, i (i)}{#if i % 2}<a href={part} target="_blank" rel="noopener noreferrer nofollow">{part}</a>{:else}{part}{/if}{/each}{/snippet}

<PageHeader title={d.title} back={{ href: back, label: d.folder.name }}>
	{#snippet status()}{#each d.labels.filter((l) => l.on) as l (l.id)}<span class="pill {l.tone}">{l.name}</span>{/each}{#if d.shared.length}<span class="pill info">Shared</span>{/if}{/snippet}
	{#snippet actions()}{#if last}<a class="btn" href={write('reply', last.id)}>Reply</a><a class="btn quiet" href={write('all', last.id)}>Reply to all</a><a class="btn quiet" href={write('forward', last.id)}>Forward</a>{/if}{/snippet}
</PageHeader>
{#if form?.message}<Notice tone={form.ok === false ? 'error' : 'ok'} focus>{form.message}</Notice>{:else if d.sent}<Notice tone="ok" focus>{d.sent}</Notice>{/if}
<Frame box={d.box} folders={d.folders} current={d.folder.id}>
	<form method="POST" action="?/do&{query}" class="bar" use:enhance>
		<button class="btn quiet small" name="do" value={d.star ? 'unstar' : 'star'} bind:this={star}><Icon name="star" />{d.star ? 'Take the star off' : 'Star'}</button>
		<button class="btn quiet small" name="do" value="unread">Mark as unread</button>
		{#if has('archive')}<button class="btn quiet small" name="do" value="archive" bind:this={archive}>Archive</button>{/if}
		{#if has('trash')}<button class="btn quiet small" name="do" value="trash" bind:this={trash}>Trash</button>{/if}
		<span class="pair"><label class="sr-only" for="to">Folder</label><select id="to" name="to"><option value="">Move to…</option>{#each d.folders.filter((f) => f.id !== d.folder.id && f.kind !== 'drafts' && f.kind !== 'sent') as f (f.id)}<option value={f.id}>{f.name}</option>{/each}</select><button class="btn quiet small" name="do" value="move">Move</button></span>
		<button type="button" class="btn quiet small print" onclick={() => window.print()}>Print</button>
	</form>
	{#if d.problem}<Notice tone="warn">Only the first words of each email show: {d.problem}</Notice>{/if}
	{#if d.before}<p><a href={at(`/p/mailbox/read?${query}&all=1`)}>Show {d.before} earlier {d.before === 1 ? 'email' : 'emails'}</a></p>{/if}
	<div class="mails">{#each d.mails as m (m.id)}
		<details class="mail" open={m.open}><summary><span class="who">{m.mine ? 'You' : m.from}{#if !m.mine && m.email && m.email !== m.from}{' '}<span class="muted address">{m.email}</span>{/if}{#if m.draft}<span class="pill warn">Draft</span>{/if}</span><span class="muted first">{m.words.split('\n').find((x) => x.trim()) ?? ''}</span><time class="muted" datetime={m.at}>{whenYearText(m.at)}</time></summary>
			<div class="body">
				<details class="heads"><summary>To {m.to || 'nobody'}</summary><dl><dt>From</dt><dd>{names([{ name: m.from === m.email ? '' : m.from, email: m.email }])}</dd>{#each [['To', m.full.to], ['Cc', m.full.cc], ['Bcc', m.full.bcc]] as const as [k, l] (k)}{#if l.length}<dt>{k}</dt><dd>{names(l)}</dd>{/if}{/each}</dl></details>
				<div class="words">{@render said(m.words)}{#if !m.words && !m.part}<span class="muted">There are no words in it.</span>{/if}</div>
				{#if m.before}<details class="before"><summary>What came before</summary><div class="words muted">{@render said(m.before)}</div></details>{/if}
				{#if m.files.length}<ul class="files" aria-label="Files">{#each m.files as f (f.part)}<li><a data-sveltekit-reload href={at(`/p/mailbox/files/file?mail=${m.id}&part=${f.part}`)}><Icon name="doc" /><span>{f.name}</span><span class="muted">{bytesWords(f.size)}</span></a></li>{/each}</ul>{/if}
				<p class="then">{#if m.draft}<a class="btn small" href={write('draft', m.id)}>Go on writing</a>{:else}<a href={write('reply', m.id)}>Reply{' '}<span class="sr-only">to the email of {whenYearText(m.at)}</span></a><a href={write('forward', m.id)}>Forward{' '}<span class="sr-only">the email of {whenYearText(m.at)}</span></a>{/if}</p>
			</div></details>{/each}</div>

	<section class="team" aria-labelledby="team"><h2 id="team">For the team</h2>
		{#if d.shared.length}<ul class="shared">{#each d.shared as h (h.id)}<li><span>Shared: <a href={at(`/p/mailbox/shared?id=${h.id}`)}>{h.label}</a></span><form method="POST" action="?/unshare&{query}" use:enhance><input type="hidden" name="id" value={h.id} /><button class="btn quiet small">Stop sharing{' '}<span class="sr-only">with {h.label}</span></button></form></li>{/each}</ul>{/if}
		<p class="muted">This conversation is only yours{d.shared.length ? ', except where you shared it' : ''}. Share it, and everybody who may open Mailboxes can read it: now, and what comes later in it.</p>
		<div class="two">
			<div>{#if d.about.length}<form method="POST" action="?/share&{query}" use:enhance><input type="hidden" name="q" value={d.aboutQ} /><label for="about">What is it about?</label><div class="pair"><select id="about" name="about">{#each d.about as a (a.key)}<option value={a.key}>{a.label}</option>{/each}</select><button class="btn quiet">Share it</button></div></form>{:else}<p>{d.aboutQ ? `Nothing found for “${d.aboutQ}”.` : 'Nobody in it is known here yet.'}</p>{/if}
				<form method="GET" class="find"><input type="hidden" name="box" value={d.box.id} /><input type="hidden" name="thread" value={d.thread} />{#if d.here}<input type="hidden" name="folder" value={d.here} />{/if}<label for="look">Look for something else</label><div class="pair"><input id="look" name="about" type="search" value={d.aboutQ} placeholder="A name, or a booking’s number" /><button class="btn quiet">Look</button></div></form></div>
			{#if d.makes.length}<form method="POST" action="?/make&{query}"><fieldset><legend>Make something from it</legend><div class="pair">{#each d.makes as m (`${m.plugin}:${m.key}`)}<button class="btn quiet" name="what" value="{m.plugin}:{m.key}"><Icon name="plus" />{m.label}</button>{/each}</div><label class="check"><input type="checkbox" name="share" value="yes" checked /> Share this conversation there too</label></fieldset></form>{/if}
			{#if d.labels.length}<form method="POST" action="?/do&{query}" use:enhance><fieldset><legend>Your labels</legend><div class="pair">{#each d.labels as l (l.id)}<button class="btn quiet small" name="do" value={l.on ? 'unlabel' : 'label'} formaction="?/do&{query}&l={l.id}" aria-pressed={l.on}>{l.on ? '✓ ' : ''}{l.name}</button>{/each}</div></fieldset></form>{/if}
		</div></section>
	<Keys {keys} />
</Frame>

<style>
	.bar, .pair { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-2); align-items: center; }
	.bar { padding-bottom: var(--space-3); }
	.bar select { width: auto; max-width: 10rem; }
	:global(html:not(.js)) .print { display: none; }
	.mail { border-top: 1px solid var(--line); }
	.mail:last-child { border-bottom: 1px solid var(--line); }
	.mail > summary { display: grid; grid-template-columns: auto minmax(0, 11rem) minmax(0, 1fr) auto; gap: var(--space-3); align-items: center; min-height: var(--target); cursor: pointer; }
	.who { font-weight: var(--weight-semibold); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.first { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.mail[open] > summary .first { visibility: hidden; }
	time { font-size: var(--text-sm); white-space: nowrap; }
	.body { padding: 0 0 var(--space-4) var(--space-5); }
	.heads { font-size: var(--text-sm); color: var(--muted); }
	dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0 var(--space-3); margin: var(--space-1) 0; }
	dd { margin: 0; overflow-wrap: anywhere; }
	.words { max-width: 46rem; margin: var(--space-3) 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: var(--text-page); }
	.before > summary { font-size: var(--text-sm); color: var(--muted); cursor: pointer; }
	.files { display: flex; flex-wrap: wrap; gap: var(--space-2); list-style: none; margin: 0 0 var(--space-3); padding: 0; }
	.files li { min-width: 0; max-width: 100%; }
	.files li > a:first-child { display: flex; gap: var(--space-2); align-items: center; margin: 0; padding: var(--space-1) var(--space-3); min-height: var(--control-h); border: 1px solid var(--line); border-radius: var(--radius); color: var(--text); }
	.files a > span:first-of-type { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.then { display: flex; gap: var(--space-4); margin: 0; }
	.team { margin-top: var(--space-6); }
	.team h2 { font-size: var(--text-md); }
	.two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr)); gap: var(--space-5); }
	.two > div { min-width: 0; }
	.two .pair select, .two .pair input { flex: 1 1 10rem; min-width: 0; width: auto; }
	.find { margin-top: var(--space-3); }
	fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
	legend { padding: 0; font-weight: var(--weight-medium); margin-bottom: var(--space-1); }
	.shared { list-style: none; margin: 0 0 var(--space-2); padding: 0; }
	.shared li { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); align-items: center; }
	@media (max-width: 47.99rem) { .mail > summary { grid-template-columns: auto minmax(0, 1fr) auto; } .first { display: none; } .body { padding-left: 0; } }
	@media print { .bar, .team, .then, .first { display: none; } }
</style>
