<script lang="ts">
	import { can, mayOpen } from '$lib/permissions';
	import Icon from '$lib/components/Icon.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import AddWidget from '$lib/components/AddWidget.svelte';
	import ChooseShortcuts from '$lib/components/ChooseShortcuts.svelte';
	import HomeGrid from '$lib/components/HomeGrid.svelte';
	import OverPage from '$lib/components/OverPage.svelte';
	import { applyAction } from '$app/forms';
	import { refreshAll } from '$app/navigation';
	import { lower } from '$lib/terms';
	import type { SubmitFunction } from '$app/forms';
	let { data, form } = $props();
	const t = $derived(data.terms);
	const c = $derived(data.counts);
	// The sample's own gear, person and booking don't tick a step: those are for theirs.
	const own = $derived({ items: c.items - (data.sample?.items ?? 0), borrowers: c.borrowers - (data.sample ? 1 : 0), bookings: c.bookings - (data.sample?.booking ? 1 : 0) });
	const steps = $derived([
		{ done: own.items > 0, href: '/admin/sheets?sheet=items', label: `Import your ${lower(data.terms.gear)} from a spreadsheet`, alt: `or add models by hand under ${data.terms.gear}` },
		{ done: c.labels > 0, href: '/admin/labels', label: 'Print QR labels and stick them on', alt: '' },
		// A rental house prices its gear before the first rental, or that rental says it costs nothing.
		...(data.money
			? [
					{ done: data.money.pricing, href: '/admin/settings/plugins/pricing', label: 'Install Pricing and invoices', alt: 'and CRM, for companies that pay' },
					{
						done: data.money.rates && !data.money.unrated, href: '/admin/models', label: 'Set a day rate on each model',
						alt: `${data.money.rates && data.money.unrated ? `${data.money.unrated.toLocaleString('en-US')} still without one; ` : ''}tick several on the list, then Change several at once`
					}
				]
			: []),
		{ done: own.borrowers > 0, href: '/admin/borrowers/new', label: `Add a ${lower(t.borrower)}`, alt: '' },
		{ done: own.bookings > 0, href: '/admin/bookings/new', label: `Make a ${lower(t.booking)}`, alt: '' },
		{ done: c.scans > 0, href: '/admin/bookings', label: 'Scan the first item out', alt: `on the ${lower(t.booking)}’s page` },
		// A school with the School set: a roster, the production questions, and who approves.
		...(data.schoolSteps
			? [
					{ done: data.schoolSteps.roster, href: '/admin/p/rosters', label: 'Import a class roster', alt: 'matched by student ID' },
					{ done: data.schoolSteps.questions, href: '/admin/p/productions/form', label: 'Pick the production questions', alt: 'a ready-made set is a good start' },
					{ done: data.schoolSteps.approvers, href: '/admin/settings/plugins/productions', label: 'Choose who approves productions', alt: 'the class’s instructor, or anyone with the role' }
				]
			: []),
		...(data.money ? [{ done: data.money.invoices > 0, href: '/admin/bookings', label: `Invoice a ${lower(t.booking)}`, alt: `Make an invoice on its page, then Issue it` }] : [])
	].filter((x) => mayOpen(data.staff, x.href)));
	const setupLeft = $derived(steps.some((s) => !s.done));
	const home = $derived(data.home);
	/** Late gear comes before the setup steps; those come before the rest of the day. */
	const urgent = $derived(home.widgets.some((w) => w.key === 'core.attention' && !!w.body?.parts?.length));
	const first = $derived((data.staff?.name ?? '').trim().split(/\s+/)[0] ?? '');
	/** The small forms of Home: sent without the page moving, then the page asks what is on it now. */
	const quiet: SubmitFunction = () => async ({ result }) => {
		if (result.type === 'redirect') { await applyAction({ type: 'success', status: 200, location: location.pathname }); await refreshAll(); } else await applyAction(result);
	};
	const today = $derived(new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: data.timeZone }));
</script>

<svelte:head><title>Home • {data.program.name}</title></svelte:head>

{#snippet grid()}<HomeGrid widgets={home.widgets} shortcuts={home.shortcuts} editing={!!home.edit} urgent={urgent && !home.own ? 'core.attention' : undefined} {quiet} />{/snippet}

<PageHeader title={home.edit ? 'Edit Home' : `${home.hello}${first ? `, ${first}` : ''}`}>
	{#snippet sub()}{#if home.edit}Drag a widget by its handle, or pull its right edge to change its width. It is saved as you go, and only you see it.{:else}{today}. {c.out === 0 ? 'Nothing is out right now.' : `${c.out.toLocaleString('en-US')} ${c.out === 1 ? 'item is' : 'items are'} out right now.`}{/if}{/snippet}
	{#snippet actions()}
		{#if home.edit}
			<a class="btn quiet" href="/admin?edit=add" data-sveltekit-reset="false"><Icon name="plus" />Add a widget</a>
			<a class="btn" href="/admin">Done</a>
		{:else}
			<a class="btn quiet edit-home" href="/admin?edit=1" title="Edit Home"><Icon name="settings" /><span>Edit<span class="edit-words">{' '}Home</span></span></a>
			{#if can(data.staff, 'checkin')}<a class="btn quiet" href="/admin/scan"><Icon name="scan" />Scan</a>{/if}
			{#if can(data.staff, 'bookings')}<a class="btn" href="/admin/bookings/new"><Icon name="plus" />New {lower(t.booking)}</a>{/if}
		{/if}
	{/snippet}
</PageHeader>

{#if form?.message}<Notice tone="error" focus>{form.message}</Notice>{/if}

{#if home.edit}
	{@render grid()}
	{#if !home.widgets.length}<p class="muted">Nothing is on your Home. <a href="/admin?edit=add">Add a widget</a>.</p>{/if}
	<div class="after">
		{#if home.own}<ConfirmDialog action="?/arrange" title="Start again from the usual Home?" trigger="Reset Home" confirm="Reset Home" quiet small><p>Your widgets, notes and shortcuts go, and Home is as it was the first day. It can’t be undone.</p>{#snippet fields()}<input type="hidden" name="do" value="reset" />{/snippet}</ConfirmDialog>{/if}
		{#if home.firstIsOurs}
			<form method="POST" action="?/arrange"><input type="hidden" name="do" value="first" /><button class="btn quiet small">Start everybody from this Home</button></form>
			<p class="muted">People who arranged their own keep it. Notes stay yours.</p>
		{/if}
	</div>
	{#if home.edit !== '1'}
		<OverPage title={home.edit === 'add' ? 'Add a widget' : 'Choose your shortcuts'} done="/admin?edit=1">
			{#if form?.message}<Notice tone="error">{form.message}</Notice>{/if}
			{#if home.edit === 'add'}<AddWidget offered={home.offered} placed={home.widgets} group={home.group} q={home.q} {quiet} plugins={can(data.staff, 'settings')} />{:else}<ChooseShortcuts chosen={home.shortcuts} pages={home.pages} {quiet} />{/if}
		</OverPage>
	{/if}
{:else}

{#if data.welcome}
	<!-- svelte-ignore a11y_autofocus -->
	<div class="notice ok welcome" role="status" tabindex="-1" autofocus>
		<p><strong>Your {data.shop ? 'shop' : 'program'} is set up.</strong></p>
		{#if data.sampleFailed}
			<p>The sample couldn’t be made, so it starts empty.{#if data.shop}{' '}Pricing and invoices and CRM are installed.{/if} The steps below take a minute or two each.</p>
		{:else if data.sample}
			<p>It starts with a sample: {data.sample.invoice ? `gear with day rates, a ${lower(t.booking)} going out today and an open invoice to take a payment on` : `a few labeled items and a ${lower(t.booking)} going out today`}. Try {data.sample.invoice ? 'them' : 'scanning it out and back in'}, then remove the sample below.</p>
		{:else}
			<p>Next: bring in your {lower(data.terms.gear)}, print labels, and scan the first item out. Each step below takes a minute or two.</p>
		{/if}
		{#if data.school && can(data.staff, 'settings')}
			<p>For a school, the School set of plugins adds class rosters, terms, production numbers and training in one press. <a href="/admin/settings/plugins#sets">See what is in each set</a>.</p>
			<form method="POST" action="/admin/settings/plugins?/installSet"><input type="hidden" name="set" value="school" /><button class="btn quiet small">Install the School set</button></form>
		{/if}
	</div>
{/if}

{#if data.trouble?.length}
	<Notice tone="error" title={data.trouble.length === 1 ? `${data.trouble[0].name} needs a look` : `${data.trouble.length} things that run by themselves need a look`}>
		{#if data.trouble.length === 1}<p>{data.trouble[0].says}</p>{:else}<ul class="rows">{#each data.trouble as x (x.key)}<li><strong>{x.name}</strong>: {x.says}</li>{/each}</ul>{/if}
		<p><a href="/admin/settings/status">Open System status</a></p>
	</Notice>
{/if}

{#if data.sample}
	<Card title="The sample" headingId="sample-h" class="sample">
		<p>Made when you set up, to try things on. When you are done, remove it: the next page lists what goes and what stays, and anything in use since stays.</p>
		<ul class="rows">
			{#if data.sample.booking}<li><a href="/admin/bookings/{data.sample.booking}">{t.booking} #{data.sample.booking}</a> <span class="muted">• going out today: hand its gear over on its page</span></li>{/if}
			{#if data.sample.invoice && mayOpen(data.staff, '/admin/p/pricing/invoice')}<li><a href="/admin/p/pricing/invoice?id={data.sample.invoice}">{data.sample.invoiceStatus === 'paid' ? 'The paid invoice' : data.sample.invoiceStatus === 'void' ? 'The void invoice' : data.sample.invoiceStatus === 'draft' ? 'The draft invoice' : 'The open invoice'}</a> <span class="muted">• {data.sample.invoiceStatus === 'paid' ? 'paid in full' : data.sample.invoiceStatus === 'void' ? 'voided: nothing is owed on it' : data.sample.invoiceStatus === 'draft' ? 'issue it, then take a payment' : 'take a payment on it'}</span></li>{/if}
			{#if data.sample.company && mayOpen(data.staff, '/admin/p/crm/company')}<li><a href="/admin/p/crm/company?id={data.sample.company}">The company</a> <span class="muted">• who the invoice is billed to</span></li>{/if}
		</ul>
		{#if can(data.staff, 'settings')}
			<p><a class="btn quiet" href="/admin/settings/sample"><Icon name="trash" />Remove the sample…</a></p>
		{/if}
	</Card>
{/if}

{#if urgent}{@render grid()}{/if}

{#if setupLeft}
	<Card title="Getting started: {steps.filter((x) => !x.done).length} to go" headingId="start-h">
		<ol class="steps">
			{#each steps.filter((x) => !x.done) as s (s.label)}
				<li class:is-done={s.done}>
					{#if s.done}<span class="tick"><Icon name="check" /></span><span class="step-text done-text"><span class="sr-only">Done:</span>{' '}{s.label}</span>{:else}<span class="step-text"><a href={s.href}>{s.label}</a>{#if s.alt}{' '}<span class="muted">({s.alt})</span>{/if}</span>{/if}
				</li>
			{/each}
		</ol>
	</Card>
{/if}

{#if data.homeNew && !data.welcome}
	<section class="card said" aria-labelledby="home-h">
		<div><h2 id="home-h">Your main address is a home page</h2><p>Visitors see it. Staff pages are at <strong>/admin</strong>: bookmark this one.</p></div>
		<form method="POST" action="?/keepHome"><a class="btn quiet small" href="/">See it</a><a class="btn quiet small" href="/admin/settings/home">Change it</a><button class="btn quiet small">Keep it as it is</button></form>
	</section>
{/if}

{#if can(data.staff, 'settings') && !data.menu.some((l) => l.href.startsWith('/admin/p/')) && !setupLeft}
	<Card title="Add what your department needs" headingId="plug-h">
		<p>Room bookings, production numbers, lab check-in, time tracking and more: each installs with one press and comes off again without losing anything.</p>
		<p><a class="btn quiet" href="/admin/settings/plugins"><Icon name="plus" />See the plugins</a></p>
	</Card>
{/if}


{#if !urgent}{@render grid()}{/if}

<p class="foot"><a class="btn quiet" href="/admin/paper" title="For when the app is down"><Icon name="print" />Print today on paper</a></p>
{/if}

<style>
	.rows { list-style: none; margin: 0; padding: 0; }
	@media (max-width: 40rem) { .rows li > a { min-height: var(--target); display: inline-flex; align-items: center; gap: var(--space-1); padding-block: 0; margin-block: calc(var(--space-2) * -1); } .steps a { display: inline-block; padding-block: calc((var(--target) - 1lh) / 2); margin-block: calc((var(--target) - 1lh) / -2); } }
	.rows li { padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	.rows li:last-child { border-bottom: 0; }
	/* On a phone a press anywhere on a one-link row opens it, as in every list. */
	@media (max-width: 40rem) {
		.rows li:not(:has(> a ~ a, button)) { position: relative; }
		.rows li:not(:has(> a ~ a, button)) > a::after { content: ''; position: absolute; inset: 0; }
	}
	:global(.notice) .rows li { border-color: color-mix(in srgb, currentColor 20%, transparent); }
	.foot { margin: 0; max-width: none; }
	/* One thing said once, on one line, with its answers at the end. */
	.said { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-3) var(--space-5); }
	.said :is(h2, p) { margin: 0; }
	.said h2 { font-size: var(--text-body); }
	.said form { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: 0; }
	.after { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); margin-top: var(--space-2); }
	.after :is(form, p) { margin: 0; }
	@media (max-width: 40rem) {
		.edit-words { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
	}
	@media (pointer: coarse), (max-width: 40rem) {
		/* The link's finger room is over the line, not in it, so a row that wraps keeps its lines together. */
		.rows li { padding: calc((var(--target) - 1.6em) / 2) 0; }
		.rows li > a { display: inline; margin: 0; }
	}
</style>
