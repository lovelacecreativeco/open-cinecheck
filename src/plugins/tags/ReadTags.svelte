<script lang="ts">
	// Read a whole case or room at once, then see it sorted before anything changes: what goes, what is missing, what has no
	// tag. One line on top says it all. A person ticks and confirms; each piece then goes through the ordinary scan.
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import type { SubmitFunction } from '@sveltejs/kit';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import { busy } from '$lib/busy';
	import { at } from '$lib/addresses';
	import { lower } from '$lib/terms';
	import LongMenu from '$lib/components/LongMenu.svelte';
	import type { MenuGroup } from '$lib/menu';
	import Capture from './Capture.svelte';
	import type { ReaderKind } from './readers.ts';
	import type { Result, Row, Sorted, Way } from './reads.ts';
	import type { OpenAudit } from './read-page.ts';
	/** Two audits of one place are told apart by when each was started. */
	const twice = (a: OpenAudit) => (audits ?? []).filter((x) => x.name === a.name).length > 1 && a.started ? `, started ${a.started}` : '';
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const FIRST = 25;
	const kinds = $derived(data.kinds as ReaderKind[]);
	const answer = $derived(form as { ok?: boolean; message?: string; did?: boolean; values?: { tags?: string } } | null);
	const terms = $derived((data.terms ?? {}) as Record<string, string>);
	const word = $derived(lower(terms.booking || 'Booking'));
	const kit = $derived((data.kit ?? null) as { id: number; name: string } | null);
	const TAGS = { href: '/admin/p/tags', label: 'Tags' };
	const read = $derived(data.read as { id: number; way: Way; open: boolean; source: string; reader: string; at: string; tags: number; result: Result | null } | undefined);
	const sorted = $derived(data.sorted as Sorted | undefined);
	const start = $derived(`/admin/p/tags/read${read ? `?way=${read.way}` : ''}`);
	const booking = $derived(data.booking as { id: number; who: string } | null);
	const audits = $derived((data.audits ?? null) as OpenAudit[] | null);
	const ways = $derived((data.ways ?? []) as Way[]);
	const way = $derived(data.way as Way);
	const waiting = $derived((data.waiting ?? []) as Array<{ id: number; way: Way; booking: number | null; who: string | null; reader: string; tags: number; at: string; from: string; n: string }>);
	/** Lists for one job are one row: the newest leads, the earlier ones stand under it. */
	const jobs = $derived(
		waiting.filter((w) => !w.booking || waiting.find((x) => x.booking === w.booking && x.way === w.way) === w).map((w) =>
			({ ...w, before: w.booking ? waiting.filter((x) => x !== w && x.booking === w.booking && x.way === w.way) : [] }))
	);
	const readAt = (w: { tags: number; reader: string; at: string }) => `${w.tags} ${w.tags === 1 ? 'tag' : 'tags'} ${w.reader ? `from ${w.reader}` : 'read here'}, ${w.at}`;
	const walk = $derived((read?.way ?? way) === 'audit' ? 'walk the room' : (read?.way ?? way) === 'in' ? 'walk around what came back' : 'walk around the case');
	const NAMES: Record<Way, string> = { out: 'Check out', in: 'Check in', audit: 'Audit', look: 'Just look' };
	const icon: Record<Way, 'checkout' | 'checkin' | 'scan' | 'info'> = { out: 'checkout', in: 'checkin', audit: 'scan', look: 'info' };
	const audit = $derived((data.audit ?? null) as { id: number; name: string | null } | null);
	const auditHref = $derived(audit ? `/admin/p/tags/read?way=audit&audit=${audit.id}` : '');
	/** Where this belongs: both steps of one job, the reading and its list, stand under the same place. */
	const trail = $derived(
		booking ? [{ href: '/admin/bookings', label: terms.bookings || 'Bookings' }, { href: `/admin/bookings/${booking.id}`, label: `${terms.booking || 'Booking'} #${booking.id}, ${booking.who}` }]
			: kit ? [{ href: '/admin/kits', label: 'Kits' }, { href: `/admin/kits/${kit.id}`, label: kit.name }]
			: audit?.name ? [{ href: '/admin/p/audits', label: 'Audits' }, { href: `/admin/p/audits/run?id=${audit.id}`, label: audit.name }]
			: null
	);
	let chosen = $state(''), reading = $state(false);
	const sending = $derived(kinds.find((k) => k.id === chosen)?.by === 'send');
	let ticked = $state(0), live = $state(false);
	let list: HTMLFormElement | undefined = $state();
	const count = () => (ticked = list?.querySelectorAll('input[name="take"]:checked').length ?? 0);
	$effect(() => {
		void sorted;
		count();
		live = true;
	});
	/** Refused: somebody else may have done it meanwhile, so the list is drawn as it stands now, not as it stood. */
	const confirming: SubmitFunction = (e) => {
		const after = busy(e) as (x: unknown) => Promise<void>;
		return async (x) => {
			await after(x);
			if (x.result.type === 'failure') await invalidateAll();
		};
	};
	const unticked = $derived(!!sorted && sorted.ready.length > 5 && sorted.ready.some((r) => !r.tick && !r.look) && !sorted.away);
	function tickAll() {
		for (const x of list?.querySelectorAll<HTMLInputElement>('#ready input[name="take"]') ?? []) x.checked = true;
		count();
	}
	/** All in the one case the title names: not said again on every row. */
	const main = $derived(sorted?.found.filter((f) => !f.aside) ?? []);
	const found = $derived(main.length > 1 && main.every((f) => f.where.startsWith('In ') && f.where === main[0].where) ? main.map((f) => ({ ...f, where: '' })) : main);
	const beside = $derived(sorted?.found.filter((f) => f.aside) ?? []);
	/** It was just done and nothing was refused: the top line says so, and a second message would only repeat it. */
	const finished = $derived(!!sorted && !!answer?.ok && !!answer.did && (!sorted.ready.length || read?.way === 'audit') && !read?.result?.refused.length);
	const doing = $derived(read?.way === 'out' ? 'Check out' : 'Check in');
	const moves = $derived(read?.way === 'out' || read?.way === 'in');
	/** Something on it can still be ticked and done. */
	const todo = $derived(!!sorted && moves && !sorted.away && (sorted.ready.length > 0 || sorted.eye.length > 0));
	const did = $derived((read?.result?.done.length ?? 0) > 0);
	/** One rule, here and while the trigger is held: green when nothing is left to look at, amber when something with a tag
	 *  didn't answer or somebody has to do something first, and neither when the rest is for the eye. */
	const tone = $derived.by(() => {
		if (!sorted || !read || sorted.away) return '';
		if (sorted.hold || sorted.blocked || sorted.missing.length || sorted.ready.some((r) => r.look && !r.tick)) return 'warn';
		if (read.way === 'audit') return sorted.whole ? 'ok' : '';
		if (did && (sorted.wanted.length || sorted.refused.length)) return 'warn';
		if (moves && !todo && !did) return '';
		return sorted.whole && !sorted.refused.length && !sorted.eye.length && !sorted.ready.some((r) => r.look) ? 'ok' : '';
	});
	/** On record as out with somebody, and heard here: news, so it isn't folded away with the spares. */
	const astray = $derived(sorted?.nearby.filter((x) => x.out).map((x) => ({ ...x, where: x.out })) ?? []);
	const spare = $derived(sorted?.nearby.filter((x) => !x.out) ?? []);
	/** A long list ends far below its button, so the button stands there once more. */
	const long = $derived(!!sorted && sorted.ready.length + sorted.eye.length > 10);
</script>

{#snippet rows(items: Row[], can: boolean)}
	{#snippet one(r: Row)}
		<li class:look={r.look && !r.tick}>
			{#if can}<label class="tick" class:one={!r.words && !r.look && !(r.held && !sorted?.hold)}><input type="checkbox" name="take" value={r.code} checked={r.tick} /><span><strong>{r.name}</strong> <span class="code">{r.code}</span>{#if r.words}<br />{r.words}{/if}{#if r.look}<br /><span class="why">{r.look}</span>{/if}{#if r.held && !sorted?.hold}<br /><span class="why">{r.held}</span>{/if}</span></label>{#if r.action && !sorted?.hold}<a class="first" href={at(r.action.href)}>{r.action.label}</a>{/if}
			{:else}<span><a href={at(r.href)}>{r.name}</a> {#if r.code}<span class="code">{r.code}</span>{/if}{#if r.words}<br />{r.words}{/if}{#if r.look}<br /><span class="why">{r.look}</span>{/if}{#if r.action && !sorted?.hold}{' '}<a href={at(r.action.href)}>{r.action.label}</a>{/if}</span>{/if}
		</li>
	{/snippet}
	<ul class="rows" class:many={items.length > 8}>{#each items.slice(0, FIRST) as r, i (i)}{@render one(r)}{/each}</ul>
	{#if items.length > FIRST}<details class="rest"><summary>Show {items.length - FIRST} more</summary><ul class="rows" class:many={items.length - FIRST > 8}>{#each items.slice(FIRST) as r, i (i)}{@render one(r)}{/each}</ul></details>{/if}
{/snippet}
{#snippet plain(items: Array<{ name: string; code: string; href: string; where?: string }>)}
	{#snippet line(r: { name: string; code: string; href: string; where?: string })}<li><span><a href={at(r.href)}>{r.name}</a> {#if r.code}<span class="code">{r.code}</span>{/if}{#if r.where}<br /><span class="muted">{r.where}</span>{/if}</span></li>{/snippet}
	<ul class="rows" class:many={items.length > 8}>{#each items.slice(0, FIRST) as r, i (i)}{@render line(r)}{/each}</ul>
	{#if items.length > FIRST}<details class="rest"><summary>Show {items.length - FIRST} more</summary><ul class="rows" class:many={items.length - FIRST > 8}>{#each items.slice(FIRST) as r, i (i)}{@render line(r)}{/each}</ul></details>{/if}
{/snippet}

{#if data.gone}
	<PageHeader title="That list isn’t kept any more" subtitle="Lists of tags are kept for 30 days." />
	<p><a class="btn" href="/admin/p/tags/read">Read again</a></p>
{:else if read && sorted}
	<PageHeader title={read.way === 'out' ? 'Check out by tags' : read.way === 'in' ? 'Check in by tags' : read.way === 'audit' ? 'Audit by tags' : 'Just look'} crumbs={trail ?? [TAGS, { href: start, label: 'Read many tags' }]} />
	{#if answer?.message && !finished}<Notice tone={answer.ok ? 'ok' : 'error'} focus>{answer.message}</Notice>{/if}
	{#if data.signed && !sorted.hold && !sorted.away && !answer}<Notice tone="ok" focus>Signed.{todo ? ` The gear can ${read.way === 'out' ? 'go out' : 'come in'} now.` : ''}</Notice>{/if}
	{#if sorted.odd}<Notice tone="warn">{sorted.odd}</Notice>{/if}
	{#if sorted.mind}<Notice tone="warn">{sorted.mind}</Notice>{/if}
	<!-- The answer, in one line a person can read from across the counter, and the one thing to do about it. -->
	{#key sorted}
		<Notice {tone} class="verdict" focus={finished} pulse>
			<span class="mark"><Icon name={tone === 'warn' ? 'alert' : (tone === 'ok' && !todo) || (read.way === 'audit' && !read.open) ? 'ok' : icon[read.way]} /></span>
			<div class="says">
				<h2>{sorted.head}</h2>
				{#if sorted.hold}<p>{sorted.hold.words} Do that first, then come back to this list.</p>{:else if sorted.blocked}<p>{sorted.blocked}</p>{/if}
				<p class="meta">{read.tags} {read.tags === 1 ? 'tag' : 'tags'} read {read.at}{read.reader ? ` by ${read.reader}` : ''}. {#if read.way === 'look'}Nothing changes: this only says what is what.{:else if todo && !did}Nothing has changed yet.{/if}{#if sorted.inCases}{' '}{sorted.inCases} of them {sorted.inCases === 1 ? 'is a piece' : 'are pieces'} inside a case, counted with the case.{/if}{#if beside.length}{' '}{beside.length} more {beside.length === 1 ? 'thing' : 'things'} of yours answered from nearby.{/if}</p>
			</div>
			{#if sorted.hold?.action}<a class="btn big" href={at(sorted.hold.action.href)}>{sorted.hold.action.label}</a>
			{:else if todo && data.may && live && !ticked}<p class="tickfirst">Tick what you can see, then {doing.toLowerCase()} here.</p>
			{:else if todo && data.may}<button class="btn big" form="take" data-busy="Working…"><Icon name={icon[read.way]} />{doing}{ticked ? ` ${ticked}` : live ? '' : ' what is ticked'}</button>
			{:else if read.way === 'audit' && read.open && audit?.name && data.may && sorted.found.length}<form method="POST" action="?/confirm&id={read.id}" use:enhance={busy}><input type="hidden" name="id" value={read.id} /><button class="btn big"><Icon name="scan" />Record {sorted.found.length} in “{audit.name}”</button></form>
			{:else if read.way === 'audit' && !read.open && audit?.name && data.may}<a class="btn big" href={auditHref}><Icon name="scan" />Read the next shelf</a>{/if}
		</Notice>
	{/key}
	{#if read.result?.refused.length}
		<Card title="Not done" headingId="not-h"><ul class="rows">{#each read.result.refused as r (r.code)}<li><span><strong>{r.name}</strong> <span class="code">{r.code}</span><br />{r.message}{#if r.action}{' '}<a href={at(r.action.href)}>{r.action.label}</a>{/if}</span></li>{/each}</ul></Card>
	{/if}

	{#if sorted.missing.length}
		<Card title="Not read ({sorted.missing.length})" headingId="missing-h">
			<p>{read.way === 'in' ? 'Still out, with a tag that didn’t answer.' : 'These have a tag that didn’t answer.'} Look for them, or read again closer.</p>
			{@render plain(sorted.missing)}
		</Card>
	{/if}

	{#if (read.way === 'out' || read.way === 'in') && (sorted.ready.length || sorted.eye.length)}
		<!-- Drawn anew for each answer, so what was ticked before can't stand for what is on it now. -->
		{#key sorted}
			<form id="take" method="POST" action="?/confirm&id={read.id}" bind:this={list} onchange={count} use:enhance={confirming}>
				<input type="hidden" name="id" value={read.id} />
				{#if sorted.ready.length}<Card title="{sorted.away ? 'What was on it' : sorted.hold ? 'Ready once that is done' : read.way === 'out' ? 'Can go out' : 'Came back'} ({sorted.ready.length})" headingId="ready-h" weight="main"><div id="ready">{@render rows(sorted.ready, data.may === true && !sorted.hold && !sorted.away)}</div>{#if live && unticked && data.may}<p><button type="button" class="btn quiet small" onclick={tickAll}>Tick all {sorted.ready.length}</button></p>{/if}</Card>{/if}
				{#if sorted.eye.length}
					<Card title="No RFID tag: check by eye ({sorted.eye.length})" headingId="eye-h">
						<p>A reader can’t see these.{sorted.away ? '' : ' Tick each one you can see.'}</p>
						{@render rows(sorted.eye, data.may === true && !sorted.away)}
					</Card>
				{/if}
				{#if sorted.hold || sorted.away || (data.may && !long)}<!-- Its button is above, or there is nothing to press until that is done. -->{:else if data.may && live && !ticked}<!-- Nothing is ticked: the top says what to do. -->{:else if data.may}<div class="go"><button class="btn big" data-busy="Working…"><Icon name={icon[read.way]} />{doing}{ticked ? ` ${ticked}` : live ? '' : ' what is ticked'}</button></div>{:else}<Notice tone="warn">Your role can’t {doing.toLowerCase()} gear.</Notice>{/if}
			</form>
		{/key}
	{/if}

	{#if read.way === 'audit' && audit && sorted.found.length && !(read.open && audit.name && data.may)}<p><a class="btn quiet" href="/admin/p/audits/run?id={audit.id}">Open the audit</a></p>{/if}
	{#if found.length}<Card title="What was read ({found.length})" headingId="found-h">{@render plain(found)}</Card>{/if}
	{#if beside.length}<Card title="Also heard ({beside.length})" headingId="beside-h" weight="quiet"><p>Yours, and near enough to answer, but not in {sorted.missing.length || !sorted.whole ? 'what was read above' : 'the case above'}.</p>{@render plain(beside)}</Card>{/if}
	{#if sorted.eye.length && (read.way === 'look' || read.way === 'audit')}
		<Card title="No RFID tag: check by eye ({sorted.eye.length})" headingId="eye-h"><p>A reader can’t see these.</p>{@render rows(sorted.eye, false)}</Card>
	{/if}

	{#if astray.length}
		<Card title="On record as out, and heard here ({astray.length})" headingId="astray-h"><p>If one is back, check it in on its own {word}.</p>{@render plain(astray)}</Card>
	{/if}
	{#if sorted.wanted.length}
		<Card title="Still to find for this {word}" headingId="want-h">
			<ul class="rows">{#each sorted.wanted as w (w.name)}<li><span><strong>{w.n} × {w.name}</strong>{#if w.by === 'hand'}<br /><span class="muted">Counted by hand on the {word}.</span>{/if}</span></li>{/each}</ul>
		</Card>
	{/if}
	{#if sorted.refused.length}<Card title="{read.way === 'out' ? 'Can’t go out' : 'Not coming in'} ({sorted.refused.length})" headingId="refused-h">{@render rows(sorted.blocked ? sorted.refused.map((x) => (x.words === sorted.blocked ? { ...x, words: '' } : x)) : sorted.refused, false)}</Card>{/if}
	{#if read.result?.done.length}<Fold title="Done from this list" note={String(read.result.done.length)}><ul class="rows">{#each read.result.done as d (d.code)}<li><span>{d.name} <span class="code">{d.code}</span></span></li>{/each}</ul></Fold>{/if}
	{#if spare.length}
		<Fold title={read.way === 'out' ? `Yours, but not needed on this ${word}` : 'Yours, but not out'} note={String(spare.length)}>
			<p>{read.way === 'out' ? `The reader heard these nearby. The ${word} doesn’t ask for them, or has enough already.` : 'The reader heard these nearby. They weren’t out, so there is nothing to check in.'}</p>
			{@render plain(spare)}
		</Fold>
	{/if}
	{#if sorted.unknown.length}
		<Fold title="Not yours, or not known" note={String(sorted.unknown.length)}>
			<p>Tags on nothing in the catalog. Clothes, books and other people’s gear often have one.</p>
			<ul class="codes">{#each sorted.unknown.slice(0, 100) as u, i (i)}<li class="mono">{u}</li>{/each}</ul>
			{#if sorted.unknown.length > 100}<p>And {sorted.unknown.length - 100} more.</p>{/if}
		</Fold>
	{/if}

	<!-- Folded again once its tags are on the list, or the list was used: what it counted is over. -->
	{#key `${read.tags} ${read.open} ${read.result?.done.length ?? 0}`}{#if !(sorted.whole && read.way === 'look')}<Fold title="Read again" note={sorted.stale ? 'starts a new list' : 'for what was missed'} open={sorted.away}>
		<form method="POST" action="?/more&id={read.id}" enctype="multipart/form-data" use:enhance={busy}>
			<input type="hidden" name="id" value={read.id} />
			<Capture {kinds} reader={String(data.reader)} speed={Number(data.speed)} {walk} small><button class="btn quiet">{sorted.stale ? 'See what was read' : 'Add these'}</button></Capture>
		</form>
	</Fold>{/if}{/key}
	<div class="after">
		<a class="btn quiet" href="/admin/p/tags/read?way={read.way}{booking ? `&booking=${booking.id}` : audit?.name ? `&audit=${audit.id}` : kit ? `&kit=${kit.id}` : ''}">Start another read</a>
		{#if read.open && read.way !== 'look' && !sorted.away}<form method="POST" action="?/putAway&id={read.id}"><input type="hidden" name="id" value={read.id} /><button class="btn quiet">Put this list away</button></form>{/if}
	</div>
{:else}
	<PageHeader title={way === 'out' ? 'Read a case to check out' : way === 'in' ? 'Read what came back' : way === 'audit' ? 'Walk the room' : kit ? `Read ${kit.name}` : 'Read many tags'} crumbs={trail ?? [TAGS]} subtitle="An RFID reader sees every tag around it at once. You see them sorted first; nothing changes until you say so." />
	{#if answer?.message}<Notice tone={answer.ok ? 'ok' : 'error'} focus>{answer.message}</Notice>{/if}
	{#if waiting.length && !booking && !kit && !audit}
		<div class:away={reading}><Card title="Waiting to be checked" headingId="wait-h" weight="main">
			<ul class="rows">{#each jobs as w (w.id)}<li><span><a href="/admin/p/tags/read?id={w.id}">{NAMES[w.way]}{w.booking ? ` #${w.booking}, ${w.who}` : w.from ? `${w.way === 'audit' ? ':' : ''} ${w.from}` : ''}</a><br /><span class="muted">{w.n ? `${w.n.charAt(0).toUpperCase()}${w.n.slice(1)}. ` : ''}{readAt(w)}</span>{#each w.before as o (o.id)}<br /><span class="muted">Earlier: <a href="/admin/p/tags/read?id={o.id}">{readAt(o)}</a></span>{/each}</span></li>{/each}</ul>
		</Card></div>
	{/if}
	<nav class="pick" class:away={reading} aria-label="What the read is for">
		{#each ways as w (w)}<a class="btn quiet" href="?way={w}{booking && (w === 'out' || w === 'in') ? `&booking=${booking.id}` : ''}" aria-current={w === way ? 'true' : undefined}><Icon name={icon[w]} />{NAMES[w]}</a>{/each}
	</nav>
	{#if !data.may}<Notice tone="warn">Your role can’t do this one. Choose another above.</Notice>
	{:else}
		<Card headingId="read-h" title={booking ? `${terms.booking || 'Booking'} #${booking.id}, ${booking.who}` : NAMES[way]}>
			<form method="POST" action="?/sort&way={way}{booking ? `&booking=${booking.id}` : ''}" enctype="multipart/form-data" use:enhance={busy}>
				<input type="hidden" name="way" value={way} />
				{#if kit}<input type="hidden" name="kit" value={kit.id} />{/if}
				{#if booking}<input type="hidden" name="booking" value={booking.id} />
				{:else if way === 'out'}
					<div class="field which"><label for="booking">Which {word}</label><LongMenu id="booking" name="booking" groups={data.bookings as MenuGroup[]} empty="Choose" what={terms.bookings || 'Bookings'} search required /><p class="hint">{data.cut ? `The first ${data.cut} are listed.` : `${terms.bookings || 'Bookings'} that are on now, or start in the next three days.`} For another, open it and press “Read tags to check out” there.</p></div>
				{:else if way === 'audit'}
					{#if audits?.length}<div class="field"><label for="audit">Which audit</label><select id="audit" name="audit" required>{#each audits as a (a.id)}<option value={a.id} selected={a.id === audit?.id}>{a.name} ({a.found} of {a.expected} found{twice(a)})</option>{/each}</select></div>
					{:else}<Notice tone="info">{#if audits}No audit is open. <a href="/admin/p/audits">Start one</a>, then press Read tags on its page.{:else}Audits come from the Inventory audits plugin, which isn’t installed.{/if}</Notice>{/if}
				{/if}
				<!-- Nothing listens while there is no audit for it to go into. -->
				{#if way !== 'audit' || audits?.length}<Capture {kinds} reader={String(data.reader)} speed={Number(data.speed)} text={answer?.values?.tags ?? String(data.heard ?? '')} {walk} bind:chosen bind:reading>
					<p class="send"><button class="btn big" class:quiet={sending} data-busy="Sorting…">{way === 'out' ? 'Next: check out' : way === 'in' ? 'Next: check in' : 'See what was read'}</button></p>
				</Capture>{/if}
			</form>
		</Card>
	{/if}
	{#if data.admin}<p class="card muted">The kind of reader everyone starts with is in <a href="/admin/settings/plugins/tags">this plugin’s settings</a>. A choice made here is kept on this device.</p>{/if}
{/if}

<style>
	/* The answer first: big enough to read with a case in both hands. */
	:global(.notice.verdict) { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-3) var(--space-4); padding: var(--space-4); scroll-margin-top: 5rem; }
	.mark { flex: none; display: grid; place-items: center; width: 2.75rem; height: 2.75rem; border-radius: 50%; background: color-mix(in srgb, currentColor 12%, transparent); }
	.mark :global(.icon) { width: 1.5rem; height: 1.5rem; }
	.says { flex: 1 1 16rem; min-width: 0; }
	.says h2 { margin: 0; font-size: var(--text-xl); line-height: 1.25; text-wrap: balance; overflow-wrap: anywhere; }
	.says p { margin: var(--space-1) 0 0; }
	.meta { color: var(--muted); font-size: var(--text-sm); }
	@media (max-width: 40rem) { :global(.notice.verdict) > .btn, :global(.notice.verdict) > form, :global(.notice.verdict) > form .btn { width: 100%; } }
	.rows { list-style: none; margin: 0; padding: 0; }
	/* A long list of short lines stands in two columns where there is room, read down and then across. */
	.rows.many { columns: 24rem; column-gap: var(--space-6); }
	.rows.many li { break-inside: avoid; }
	.rows li:has(> .one) { padding: 0; }
	/* A name is a target a thumb can hit, not a line of text. */
	.rows li > span > a:first-child { display: inline-flex; align-items: center; min-height: var(--target); }
	.rows li:has(> span > a:first-child) { padding-block: 0; }
	.rows li:has(> span > a:first-child):has(br) { padding-bottom: var(--space-2); }
	.send { margin: 0; }
	.tickfirst { margin: 0; font-weight: var(--weight-strong); }
	/* While tags come in, a phone keeps only the count. */
	@media (max-width: 40rem), (max-height: 34rem) { :is(div, nav).away { display: none; } }
	.which { max-width: 34rem; }
	.rows li { padding: var(--space-2) 0; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
	.rows li:last-child { border-bottom: 0; }
	/* The last one keeps its line's height, so the longer column is the first; the rule under both columns is cut off. */
	.rows.many li:last-child { border-bottom: 1px solid transparent; }
	.rows.many { clip-path: inset(-6px -6px 1px -6px); }
	.tick { display: flex; gap: var(--space-3); align-items: flex-start; min-height: 44px; font-weight: inherit; cursor: pointer; }
	.tick.one { align-items: center; }
	.tick.one input { margin-top: 0; }
	.tick input { flex: none; margin-top: 0.125rem; }
	.look { background: var(--warn-bg); padding-inline: var(--space-3); }
	.first { display: inline-flex; align-items: center; min-height: var(--target); margin-left: calc(1.25rem + var(--space-3)); }
	.why { font-weight: var(--weight-strong); }
	.go { margin: var(--space-4) 0; }
	.big { min-height: 3.25rem; }
	.codes { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-1); }
	.codes li { overflow-wrap: anywhere; }
	.pick, .after { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: 0 0 var(--space-4); }
	.after { margin: var(--space-5) 0 0; }
	.pick [aria-current] { border-color: var(--accent-ink); font-weight: var(--weight-strong); }
	@media (max-width: 40rem) { .go .btn, form .big { width: 100%; justify-content: center; } }
</style>
