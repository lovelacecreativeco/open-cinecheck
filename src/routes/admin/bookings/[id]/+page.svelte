<script lang="ts">
	import Tag from '$lib/components/ui/Tag.svelte';

	import ShowMore from '$lib/components/ShowMore.svelte';
	import SentEmails from '$lib/components/SentEmails.svelte';
	import PaperLink from '$lib/components/PaperLink.svelte';
	import { lower } from '$lib/terms';
	import { can } from '$lib/permissions';
	import { enhance } from '$app/forms';
	import { busy } from '$lib/busy';
	import ScanBox from '$lib/components/ScanBox.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import FactGrid from '$lib/components/ui/FactGrid.svelte';
	import Fact from '$lib/components/ui/Fact.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import { dayText, whenText } from '$lib/format';
	import { isNoEnd } from '$lib/no-end';
	import { lineCounts } from './counts';
	import Held from './Held.svelte';
	import HandedOver from './HandedOver.svelte';
	import Counted from './Counted.svelte';
	import CheckIn from './CheckIn.svelte';
	import Lines from './Lines.svelte';
	import Times from './Times.svelte';
	let { data, form } = $props();
	// While returns are recorded at an earlier time, every check-in form on this page carries it.
	const late = $derived(data.earlier?.on?.query ?? '');
	const t = $derived(data.terms);
	const b = $derived(data.booking);
	const word = $derived(t.booking.toLowerCase());
	/** Back from a plugin's button: what it did is on top, so the scan box doesn't take the page down to itself. */
	const stay = $derived(data.notices.some((n) => n.plugin === data.pressed) && !form);
	const live = $derived(b.status === 'reserved' || b.status === 'out');
	const scanNow = $derived(live && !data.laterDay && !data.past);
	const { everOut, outCount } = $derived(lineCounts(data));
	const openCount = $derived(data.assigned.filter((a) => !a.in_at).length + data.lines.reduce((n, l) => n + l.outNow, 0));
	/** Lines of a closed booking with pieces that were never handed over, and a new booking for just those. */
	const neverOut = $derived(b.status === 'returned' ? data.lines.map((l) => ({ key: l.key, name: l.name, n: l.qty - everOut(l) })).filter((l) => l.n > 0) : []);
	/** Pricing is on for this one (its price or invoice is on the page): booking the rest again could charge it twice. */
	/** A plugin's own way to do what a scan box does stands beside that box, while the box is there. */
	const besideOut = $derived(scanNow ? data.pluginLinks.filter((l) => l.beside === 'checkout') : []);
	const besideIn = $derived(data.assigned.some((a) => !a.in_at) ? data.pluginLinks.filter((l) => l.beside === 'checkin') : []);
	const moreLinks = $derived(data.pluginLinks.filter((l) => !besideOut.includes(l) && !besideIn.includes(l)));
	const charged = $derived([...data.notices, ...data.pluginLinks].some((x) => x.plugin === 'pricing'));
	/** A new booking filled in with who and what this one is, for the class or the shoot that comes back every week. */
	const sameHref = $derived(
		can(data.staff, 'bookings') && data.lines.length && !neverOut.length
			? `/admin/bookings/new?${new URLSearchParams([['borrower', String(b.borrower_id)], ...data.lines.map((l) => [l.key, String(l.qty)])])}`
			: ''
	);
	const againHref = $derived(
		`/admin/bookings/new?${new URLSearchParams([['borrower', String(b.borrower_id)], ...(new Date(b.return_at) > new Date() ? [data.returnInput ? ['return', data.returnInput] : ['no_end', 'yes']] : []), ...neverOut.map((l) => [l.key, String(l.n)])])}`
	);
	// The next step decides the one black button: checking out while anything is still to go, then checking in.
	// A unit that went out and came back is done: it isn't "still to go".
	const toGo = $derived(data.lines.reduce((n, l) => n + Math.max(0, l.qty - outCount(l) - l.back), 0));
	// As the lists count: a kit is one thing until it goes out, then the pieces that went with it.
	const units = $derived(data.lines.reduce((n, l) => n + (l.kit ? new Set(data.assigned.filter((a) => a.line_id === l.id).map((a) => a.code)).size + Math.max(0, l.qty - everOut(l)) : l.qty), 0));
	/** What can be printed now: what is left to get ready, what went out, what is still out. */
	const lists = $derived([
		...(live && toGo > 0 ? [{ kind: 'pull', label: 'Pull list' }] : []),
		...(data.assigned.length || data.moves.length ? [{ kind: 'out', label: 'Checkout list' }] : []),
		...(openCount ? [{ kind: 'due', label: 'Still out' }] : [])
	]);
	/** While anything is still to go out, getting it ready comes first: the pull list stands above the scan box. */
	const listsFirst = $derived(lists.filter((l) => l.kind === 'pull'));
	const listsLater = $derived(lists.filter((l) => l.kind !== 'pull'));
	const outFirst = $derived(live && toGo > 0);
	const allOut = $derived(live && toGo === 0 && data.lines.length > 0);
	// The latest scan-out answer: from the scan box when JavaScript sends scans itself, else from the page's post.
	let liveScan: { ok: boolean; at?: string } | null = $state(null);
	const scan = $derived(liveScan ?? form?.scan ?? null);
	let liveIn: { ok: boolean; message?: string } | null = $state(null);
	const scanIn = $derived(liveIn ?? form?.scanIn ?? null);
	const fresh = $derived(scan?.ok && scan.at ? scan.at : null);
	// A plugin asked for something before gear goes out (a signature): its notices lead the page.
	const waits = $derived(data.notices.filter((n) => !n.fact && (n.tone === 'warn' || n.tone === 'error')));
	// Waiting labels whose own hold is done: a notice about other gear doesn't keep them back.
	const heldReady = $derived(data.held.filter((h) => !h.waits));
	const asideOn = (line: number) => data.held.reduce((n, h) => n + (h.ready && h.line_id === line ? h.qty ?? 0 : 0), 0);
	const left = $derived(data.aside ? Math.max(0, data.aside.toGo - data.aside.ready) : toGo);
	const readyAns = $derived((form as { ready?: { ok: boolean; message: string; verdict?: string; hand: number | null } } | null)?.ready ?? null);
	const fine = $derived(data.notices.filter((n) => !n.fact && n.tone !== 'warn' && n.tone !== 'error'));
	const noteAns = $derived((form as { note?: { ok: boolean; message: string; typed?: string } } | null)?.note);
</script>

<svelte:head><title>{t.booking} #{b.id} • {data.program.name}</title></svelte:head>

<PageHeader crumbs={[{ href: '/admin/bookings', label: t.bookings }]}>
	{#snippet heading()}{t.booking} #{b.id}: {b.borrower}{/snippet}
	{#snippet status()}<StatusBadge status={b.status} />{#if data.waiting}{' '}<StatusBadge tone="info">Part is back</StatusBadge>{/if}{#if data.overdue}{' '}<StatusBadge tone="danger">Overdue</StatusBadge>{:else if b.dropped_at && openCount}{' '}<StatusBadge status="dropped" />{/if}{/snippet}
	{#snippet actions()}{#if sameHref}<a class="btn quiet head-link" href={sameHref}>Book the same {lower(t.gear)}</a>{/if}<a class="btn quiet head-link" href="/admin/borrowers/{b.borrower_id}">{t.borrower}’s page</a>{/snippet}
</PageHeader>

{#each data.allowed as a, i (i)}<Notice tone="info"><p><strong>Allowed once{a.change}</strong> by {a.by}, though {a.rules} refused it. Reason: “{a.reason}”</p></Notice>{/each}

<!-- What a plugin's button did, in the plugin's own words of now: the address says only whose button it was. -->
{#each data.notices as n (n)}{#if stay && n.fact && n.plugin === data.pressed}<Notice tone="ok" role="status">{n.fact.label}: {n.fact.value}{n.fact.note ? `. ${n.fact.note}` : ''}.</Notice>{/if}{/each}
<FactGrid class="facts">
	<Fact label="Pickup">{whenText(b.pickup_at)}</Fact>
	<Fact label="Due back">{isNoEnd(b.return_at) ? 'No end date' : whenText(b.return_at)}</Fact>
	<Fact label={t.borrower}><a href="/admin/borrowers/{b.borrower_id}">{b.borrower}</a>{#if b.group_name}<span class="fact-sub"><Tag name={b.group_name} /></span>{/if}</Fact>
	<Fact label={t.gear}>{units} {units === 1 ? 'piece' : 'pieces'} • {data.lines.length} {data.lines.length === 1 ? 'line' : 'lines'}<span class="muted fact-sub">{openCount ? `${openCount} out now` : 'None out now'}</span></Fact>
	{#each data.notices as n (n)}{#if n.fact}<Fact label={n.fact.label}>
		{#if n.tone === 'warn' || n.tone === 'error'}<span class="look"><Icon name="alert" /></span><span class="visually-hidden">Needs a look: </span>{/if}{#if n.action}<a href={n.action.href}>{n.fact.value}</a>{:else}{n.fact.value}{/if}{#if n.fact.note}<span class="muted fact-sub">{n.fact.note}</span>{/if}
		{#if n.press}<!-- Sent as a plain form: a refusal is said on the plugin's own page. --><form method="POST" action="/admin/p/{n.plugin}{n.press.page && `/${n.press.page}`}?/act" class="fact-press">
			<input type="hidden" name="_action" value={n.press.action} />{#each Object.entries(n.press.values ?? {}) as [k, v] (k)}<input type="hidden" name={k} value={v} />{/each}<button class="btn quiet">{n.press.label}</button>
		</form>{/if}
	</Fact>{/if}{/each}
</FactGrid>

<!-- What the last person wanted the next one to know: above everything that can be pressed. -->
{#if b.note || can(data.staff, 'bookings')}
	<section class="note" aria-label="Note">
		{#if b.note}<p class="said"><Icon name="info" /><span><b>Note:</b> {b.note}</span></p>{/if}
		{#if noteAns}<Notice tone={noteAns.ok ? 'ok' : 'error'} focus>{noteAns.message}</Notice>{/if}
		{#if can(data.staff, 'bookings')}
			<details open={noteAns && !noteAns.ok ? true : undefined}>
				<summary>{b.note ? 'Change the note' : 'Add a note'}</summary>
				<form method="POST" action="?/note" use:enhance={busy}>
					<Field id="note" label="Note" hint="For staff: on this page and the pull list, never on what {/^[aeiou]/i.test(t.borrower) ? 'an' : 'a'} {lower(t.borrower)} sees.">{#snippet control(a)}<textarea name="note" rows="2" maxlength="500" {...a} defaultValue={noteAns?.typed ?? b.note}></textarea>{/snippet}</Field>
					<button class="btn quiet">Save the note</button>
				</form>
			</details>
		{/if}
	</section>
{/if}

<!-- The scan box keeps the focus after Book it, so the first label scanned goes in: this notice is only said. -->
{#if data.created && !form}<Notice tone="ok" role="status">{#if data.build}Started. Scan each label: it’s added and goes out.{:else if data.laterDay}Reserved for {dayText(b.pickup_at)}.{:else}Booked. Scan each item’s label below to check it out.{/if}</Notice>{/if}
{#if data.signed && !form}<Notice tone="ok" focus title="Signed.">
	{#if data.held.length && heldReady.length === data.held.length}
		<!-- Everything that waited is ready now: check it out from here, one press after the hand-over. -->
		<form method="POST" action="?/handover" use:enhance={busy}><button class="btn"><Icon name="checkout" />{data.held.length === 1 ? 'Check it out now' : `Check all ${data.held.length} out now`}</button></form>
	{:else if data.held.length}<p>Now check out what was waiting: the button is under “Waiting to go out”.</p>
	{:else if data.build}<p>Scan each label: it’s added and goes out.</p>
	{:else}<p>Scan the labels to check the gear out.</p>{/if}
</Notice>{/if}
{#if form?.cancel}<Notice tone={form.cancel.ok ? 'ok' : 'error'} focus>{form.cancel.message}</Notice>{/if}
{#if form?.dropped}<Notice tone={form.dropped.ok ? 'ok' : 'error'} focus>{form.dropped.message}</Notice>{/if}
{#if data.short}
	<Notice tone="warn" id="short" title="Short of {lower(t.gear)}">
		<ul class="short">
			{#each data.short.short as x (x.lineId)}
				{@const way = data.short.instead.find((i) => i.what === x.what)}
				<li><strong>{x.what}</strong>: {x.needs} booked, {x.free ? `${x.free} free` : 'none free'} then.{#if way?.like.length}{' '}Free instead: {way.like.map((l) => l.name).join(', ')}.{/if}{#if way?.next}{' '}Enough again {way.next}.{/if}</li>
			{/each}
		</ul>
		<p>Something is out of service, lost or not back in time.</p>
		{#if data.short.links.length}<div class="actions">{#each data.short.links as l, i (l.href + i)}<a class="btn small quiet" href={l.href}>{l.label}</a>{/each}</div>{/if}
	</Notice>
{/if}
{#if b.dropped_at && openCount}
	<Notice tone="info" title="Dropped off {whenText(b.dropped_at)}, {openCount} not scanned in yet">
		<p>It isn’t late from then on. Scan it in below when you can: each piece is recorded as back at that time.</p>
		{#if can(data.staff, 'checkin')}<form method="POST" action="?/dropped" use:enhance={busy}><input type="hidden" name="on" value="no" /><button class="btn quiet">The rest wasn’t there</button></form>{/if}
	</Notice>
{/if}
{#if form?.reopened}<Notice tone={form.reopened.ok ? 'ok' : 'error'} focus>{form.reopened.message}</Notice>{/if}
{#if !live && scan && !form?.cancel}<Notice tone={scan.ok ? 'ok' : 'error'} focus>{(scan as { message?: string }).message}</Notice>{/if}
<!-- A question left over from a scan ("how many came back?") is settled once nothing is out. -->
{#if !openCount && scanIn && !('count' in scanIn && scanIn.count)}<Notice tone={scanIn.ok ? 'ok' : 'error'} focus>{scanIn.message}</Notice>{/if}
{#if b.status === 'returned' && neverOut.length}
	<Notice tone="warn" title="{neverOut.reduce((n, l) => n + l.n, 0)} booked {neverOut.reduce((n, l) => n + l.n, 0) === 1 ? 'piece' : 'pieces'} never went out">
		<div class="notice-row">
			<p>{neverOut.map((l) => `${l.n} × ${l.name}`).join(', ')}. This {word} is closed.{#if charged}{' '}Its price may already include {neverOut.reduce((n, l) => n + l.n, 0) === 1 ? 'it' : 'them'}: check before charging again.{/if}</p>
			{#if can(data.staff, 'bookings')}<a class="btn quiet" href={againHref}>Still to come? Book {neverOut.reduce((n, l) => n + l.n, 0) === 1 ? 'it' : 'them'} again</a>{/if}
		</div>
	</Notice>
{/if}
{#if form?.kitBack}<Notice tone={form.kitBack.ok ? 'ok' : 'error'} focus>{form.kitBack.message}</Notice>{/if}
{#if form?.byhand}<Notice tone={form.byhand.ok ? 'ok' : 'error'} focus>{form.byhand.message}</Notice>{/if}
{#if form?.handover}<Notice tone={form.handover.tone} focus>{form.handover.message}</Notice>{/if}

{#each waits as n, i (n.plugin + n.title + i)}
	<Notice tone={n.tone} class="plugin-notice">
		<div class="notice-row">
			<div><p><strong>{n.title}</strong></p>{#if n.text}<p>{n.text}</p>{/if}</div>
			{#if n.action && live}<a class="btn" href={n.action.href}>{n.action.label}</a>{/if}
		</div>
	</Notice>
{/each}

<Held {data} {left} {heldReady} {charged} />
{#snippet cantPrint()}{#if data.cantPrint.length}<span class="hint cant-print">{data.cantPrint.slice(0, 12).join(' ')}{data.cantPrint.length > 12 ? ' and others' : ''} print as “?” on these lists: the PDF’s letters don’t cover them.</span>{/if}{/snippet}

<div class="record">
	<div class="wide">
		{#if form?.pickup?.ok && !data.laterDay}<Notice tone="ok" role="status">{form.pickup.message}</Notice>{/if}
		{#if live && data.laterDay}
			{#if form?.pickup && !form.pickup.ok}<Notice tone="error" focus title="Not handed over.">{form.pickup.message}</Notice>{/if}
			<Notice tone="info">
				<p class="later"><Icon name="clock" />Pickup is {whenText(b.pickup_at)}. The labels are scanned out on that day.</p>
				{#if can(data.staff, 'bookings') && !data.held.length}
					<form method="POST" action="?/pickupNow" use:enhance={busy} class="pickup-now">
						<button class="btn"><Icon name="checkout" />Hand it over now</button>
						<span class="hint">Moves the pickup to now if the gear is free from now, then shows the scan box.{#if charged}{' '}The price stays as booked.{/if}</span>
					</form>
				{/if}
			</Notice>
		{/if}
		{#if data.past && toGo > 0}
			<Notice tone="info"><p>{#if b.status === 'reserved' && !data.lines.some((l) => everOut(l) > 0)}Nobody collected this, and its return time has passed. {#if can(data.staff, 'bookings')}<a href="#due">Change the return time</a> if it is still to go out, or <a href="#cancel">cancel it</a>.{/if}{:else}The return time has passed, so nothing more can go out. {#if can(data.staff, 'bookings')}<a href="#due">Change the return time</a> to hand over the rest.{/if}{/if}</p></Notice>
		{/if}
		{#if listsFirst.length}
			<p class="lists-first">{#each listsFirst as l (l.kind)}<PaperLink href="/admin/bookings/{b.id}/list.pdf?kind={l.kind}" label={l.label} />{/each}{@render cantPrint()}</p>
		{/if}
		{#if data.getsReady && toGo > 0 && can(data.staff, 'checkout')}
			<section class="card main scan-panel" aria-labelledby="ready-h" id="ready">
				<div class="scan-head">
					<h2 id="ready-h">Get it ready</h2>
					<p class="who-line">For {b.borrower}, {whenText(b.pickup_at)} • {left ? `${left} still to set aside` : 'everything is set aside'}</p>
				</div>
				<ScanBox action="?/ready&ready=1" addAction="?/ready&ready=1&add=1" id="ready-code" label="Scan what you take off the shelf" hint="It’s set aside for this {word}. Nothing goes out yet. Or type its code and press Enter." button="Set aside" result={readyAns && !readyAns.hand ? readyAns : null} focus={!stay && (!data.laterDay || !!form)} quiet={!left} next={left ? null : { text: 'Nothing left to fetch.', href: '/admin', label: 'Back to Home' }} />
				{#if !data.laterDay}<ul class="plugin-links beside"><li><a class="btn quiet" href="/admin/bookings/{b.id}">Hand it over instead</a></li></ul>{/if}
			</section>
		{:else if scanNow}
			<section class="card main scan-panel" aria-labelledby="scan-h">
				<div class="scan-head">
					<h2 id="scan-h">Check out to <a href="/admin/borrowers/{b.borrower_id}">{b.borrower}</a></h2>
					<p class="who-line">{isNoEnd(b.return_at) ? 'No end date' : `Due back ${whenText(b.return_at)}`}{#if live}{' '}• {data.lines.length === 0 ? 'nothing on it yet' : toGo === 0 ? 'everything booked is out' : `${toGo} still to go out`}{/if}</p>
				</div>
				<ScanBox action={data.build ? '?/scan&build=1' : '?/scan'} addAction="?/scanAdd" id="code" label="Scan an item or kit label" hint={data.build ? 'Each label scanned is added to this ' + word + ' and goes out. Or type its code and press Enter.' : data.lines.length ? `Or type its code and press Enter. No labels yet? Each line under “On this ${word}” lists the free ones to hand over.` : 'Or type its code and press Enter.'} button="Check out" result={form?.scan && !form.scan.hand ? form.scan : null} onanswer={(a) => (liveScan = a as { ok: boolean; at?: string })} quiet={!outFirst && !data.build} focus={!stay && (outFirst || !openCount || data.build)} next={data.build ? { text: 'Scan the next label, or', href: '/admin', label: 'finish and go back to Home' } : allOut ? { text: 'Everything booked is out.', href: '/admin', label: 'Back to Home' } : null} />
				{#if outFirst && !data.build && left}<p class="get-ready"><a href="?ready=1#ready">They aren’t here yet? Get it ready first</a></p>{/if}
				{#if besideOut.length}<ul class="plugin-links beside">{#each besideOut as l, i (l.plugin + l.href + i)}<li><a class="btn quiet" href={l.href}>{l.label}</a></li>{/each}</ul>{/if}
				{#if allOut && !scan?.ok && !data.build}
					<p class="all-out"><Icon name="check" />Everything booked is out. <a class="btn small" href="/admin">Back to Home</a></p>
				{/if}
			</section>
		{/if}

		<HandedOver {data} {form} {late} {fresh} {scanNow} />
		<Counted {data} {form} {late} {live} {scanNow} {asideOn} />
		<CheckIn {data} {form} {late} {openCount} {scanNow} {outFirst} {besideIn} bind:liveIn />
	</div>

	<div class="narrow">
		<Lines {data} {form} {live} {scanNow} {left} bind:liveScan />
		{#if listsLater.length}
			<Card title="Lists to print" headingId="lists-h" weight="quiet">
				<ul class="plugin-links">{#each listsLater as l (l.kind)}<li><PaperLink href="/admin/bookings/{b.id}/list.pdf?kind={l.kind}" label={l.label} /></li>{/each}</ul>
				{@render cantPrint()}
			</Card>
		{/if}

		{#if moreLinks.length}
			<!-- One quiet list, always shown, however many there are: the same link looks the same before and after the gear goes
			     out, and there is no wall of buttons of the same weight. Each plugin puts its most used first. -->
			<Card title="More for this {word}" headingId="more-h" weight="quiet">
				<ul class="more-links">{#each moreLinks as l, i (l.plugin + l.href + i)}<li>{#if l.print}<PaperLink class="" href={l.href} label={l.label} />{:else}<a href={l.href}>{l.label}</a>{/if}</li>{/each}</ul>
			</Card>
		{/if}

		{#each fine as n, i (n.plugin + n.title + i)}
			<Card class="plugin-card">
				<p class="plugin-title"><StatusBadge tone={n.tone === 'ok' ? 'ok' : 'info'}>{n.title}</StatusBadge></p>
				{#if n.text}<p>{n.text}</p>{/if}
				{#if n.action}<p><a href={n.action.href}>{n.action.label}</a></p>{/if}
			</Card>
		{/each}

		{#if data.emails.rows.length}
			<Card title="Emails" headingId="emails-h" weight="quiet">
				<SentEmails emails={data.emails.rows} />
				<ShowMore more={data.emails.more} many="emails" />
			</Card>
		{/if}

		<Times {data} {form} {live} />
		{#if b.status === 'cancelled' && data.canReopen}
			<Card title="Put this {word} back" headingId="reopen-h" weight="quiet">
				<form method="POST" action="?/reopen" use:enhance={busy}>
					<p class="hint">With the same gear and return time, if it is all still free. A pickup time that has passed becomes now.</p>
					<button class="btn quiet">Put it back</button>
				</form>
			</Card>
		{/if}
		{#if data.waiting}
			<Fold title="Close this {word}" note="Nothing more is going out" open={!!form?.cancel && !form.cancel.ok} id="close">
				<form method="POST" action="?/closeRest" use:enhance={busy}>
					<p class="hint">Everything that went out is back. It closes by itself when it is due back; close it now if the rest isn’t being picked up.</p>
					<button class="btn quiet">Close this {word}</button>
				</form>
			</Fold>
		{:else if b.status === 'reserved'}
			<Fold title="Cancel this {word}" note="Frees its gear for others" tone="danger" open={!!form?.cancel && !form.cancel.ok} id="cancel">
				<form method="POST" action="?/cancel" use:enhance={busy} class="cancel">
					<!-- A tick first, so a stray click cancels nothing. -->
					<label class="check" for="sure-cancel"><input type="checkbox" id="sure-cancel" name="sure" value="yes" required /> Yes, cancel this {word}. Its gear is free for others.</label>
					<button class="btn danger">Cancel this {word}</button>
				</form>
			</Fold>
		{/if}
		{#if data.seesActivity}<p class="activity"><a href="/admin/settings/activity?kind=all&booking={b.id}">Everything done on this {word}</a></p>{/if}
	</div>
</div>

<style>
	/* A record page: the work on the left, short summaries and secondary folds in a narrow column. */
	.note { margin-block: var(--space-3); }
	.note .said { display: flex; gap: var(--space-2); margin: 0; padding: var(--space-3) var(--space-4); border: 1px solid var(--warn); border-radius: var(--radius); background: var(--warn-bg); white-space: pre-line; overflow-wrap: anywhere; }
	.note .said > :global(.icon) { flex: none; margin-top: 0.2em; color: var(--warn); }
	.note textarea { width: 100%; max-width: 40rem; }
	.record { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0 var(--stack-gap); align-items: start; }
	@media (min-width: 75rem) { .record { grid-template-columns: minmax(0, 2fr) minmax(22rem, 1fr); } }
	.record > div { min-width: 0; }
	/* On a phone the four facts are two rows of two, so the scan box is nearer the first screen. */
	@media (max-width: 40rem) { :global(.fact-grid.facts > div) { flex: 1 1 calc(50% - 1px); padding: var(--space-2) var(--space-3); } }
	.look { margin-inline-end: var(--space-1); color: var(--warn); }
	.fact-press { margin-top: var(--space-2); }
	.fact-sub { display: block; font-weight: var(--weight-regular); font-size: var(--text-sm); }
	.notice-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-3); }
	.notice-row p { margin: 0; }
	.get-ready { margin: var(--space-3) 0 0; }
	.later { display: flex; gap: var(--space-2); align-items: center; }
	.pickup-now { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); align-items: center; margin-top: var(--space-3); }
	.cancel { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
	.plugin-title { margin: 0 0 var(--space-2); }
	/* A plugin's title can be long ("Fall 2026: everything back by Thu, Dec 17"): it wraps on a narrow phone. */
	.plugin-title :global(.pill) { white-space: normal; max-width: 100%; }
	.all-out { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin: var(--space-3) 0 0; font-weight: var(--weight-semibold); }
	.lists-first { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin: 0 0 var(--space-4); max-width: none; }
	.cant-print { display: block; flex-basis: 100%; margin-top: var(--space-2); }
	/* On a phone the borrower's name in the scan card is the link to their page, so the scan box starts on screen. */
	@media (max-width: 40rem) { :global(.head-link) { display: none; } }
	.plugin-links.beside { margin-top: var(--space-3); }
	.plugin-links { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.more-links { list-style: none; margin: 0; padding: 0; }
	.more-links li { border-bottom: 1px solid var(--line); }
	.more-links li:last-child { border-bottom: 0; }
	/* Each link is as tall as its row, so a thumb between two opens the nearer one. */
	.more-links :global(a) { display: flex; align-items: center; min-height: var(--target); padding-block: 0; margin-block: 0; }
</style>
