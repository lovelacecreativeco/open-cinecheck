<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import PaperLink from '$lib/components/PaperLink.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import { lower } from '$lib/terms';
	let { data, form } = $props();
	const f = $derived(form as { saved?: boolean; errors?: Record<string, string>; kept?: string; listsSaved?: boolean; listErrors?: Record<string, string> } | null);
</script>

<svelte:head><title>Documents • {data.program.name}</title></svelte:head>

<PageHeader title="Documents" crumbs={[{ href: '/admin/settings', label: 'Settings' }]}>
	{#snippet sub()}{data.pricingOn ? 'Invoices, quotes and signed agreements' : 'Lists and signed agreements'} share one letterhead: your name and logo (Settings → General), your main color (Settings → Colors), and the lines below.{/snippet}
	{#snippet actions()}<PaperLink href="/admin/settings/documents/sample.pdf" label="See a sample PDF" />{/snippet}
</PageHeader>

{#if f?.saved}<Notice tone="ok" focus><p>Saved. New documents use it; ones already sent keep the letterhead they had.</p></Notice>{/if}

<form method="POST" action="?/letterhead" use:enhance={busy} data-keep class="card" aria-labelledby="lh-h">
	<h2 id="lh-h">Under your name</h2>
	<Field id="lines" label="Lines" hint="Up to {data.max} lines: an address, a phone number, a website, a tax number. One per line, in the order they print." error={f?.errors?.lines}>
		{#snippet control(a)}<textarea name="lines" rows={data.max} {...a}>{f?.kept ?? data.lines.join('\n')}</textarea>{/snippet}
	</Field>
	<button class="btn primary">Save</button>
</form>

{#if f?.listsSaved}<Notice tone="ok" focus><p>Saved. Lists and new papers use it. {data.pricingOn ? 'Invoices, quotes and agreements already sent or signed' : 'Agreements already signed'} stay as they are.</p></Notice>{/if}
<form method="POST" action="?/lists" use:enhance={busy} data-keep class="card" aria-labelledby="gl-h">
	<h2 id="gl-h">How {lower(data.terms.gear)} is listed</h2>
	<Field id="group" label="Group by" hint="On checkout lists, still-out lists, {lower(data.terms.booking)} lists and agreements, then A to Z in each group. The groups of a field with choices stand in the order of its choices; any others, A to Z." error={f?.listErrors?.group}>
		{#snippet control(a)}<select name="group" {...a}>{#each data.groups as g (g.value)}<option value={g.value} selected={g.value === data.group}>{g.label}</option>{/each}</select>{/snippet}
	</Field>
	<p class="muted by">
		{#if data.gaps?.without}<a href="/admin/{data.gaps.on}?missing=group">{data.gaps.without.toLocaleString('en-US')} of {data.gaps.of.toLocaleString('en-US')} {data.gaps.of === 1 ? 'item' : 'items'}</a> {data.gaps.of === 1 ? 'has' : 'have'} no {lower(data.gaps.label)} yet: they are listed last, under “No {lower(data.gaps.label)}”. Tick several in that list to fill it in at once.{/if}
		{#if !data.groups.some((g) => g.value.startsWith('field:'))}To group by something of your own, like Department, add it as a text or a list in <a href="/admin/settings/fields">Custom fields</a>. It is then a choice here.{/if}
	</p>
	{#if data.pricingOn}<label class="choice" for="invoices"><input type="checkbox" id="invoices" name="invoices" value="yes" checked={data.groupsInvoices} /> <span>Group invoices, quotes and contracts too<span class="hint">Each group has its own subtotal.</span></span></label>{/if}
	<label class="choice" for="values"><input type="checkbox" id="values" name="values" value="yes" checked={data.values} /> <span>Show what each piece is worth<span class="hint">On checkout and still-out lists, from the Value on each item or model. A piece with no value has none on the list.</span></span></label>
	<button class="btn">Save</button>
</form>

<Card title="What prints at the end" headingId="terms-h">
	{#if data.termsOn}
		<p>Your terms print on the documents each one is set for.</p>
		<p><a class="btn quiet" href="/admin/p/terms">Open Terms</a></p>
	{:else}
		<p>Install the Terms plugin to print your rental terms, cancellation policy or house rules on {data.pricingOn ? 'invoices, quotes and signed agreements' : 'signed agreements'}.</p>
		<p><a class="btn quiet" href="/admin/settings/plugins/terms">Open the Terms plugin</a></p>
	{/if}
</Card>

<style>
	textarea { width: 100%; max-width: 36rem; }
	.choice .hint { display: block; margin: 0; }
	.by { margin: 0 0 var(--space-4); max-width: 40rem; }
</style>
