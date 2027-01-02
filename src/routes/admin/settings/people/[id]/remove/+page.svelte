<script lang="ts">
	// What somebody who leaves still holds, ticked, with one place to say who gets it. Plain form; works without JavaScript.
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import { dayText } from '$lib/format';
	import { siteWords } from '$lib/terms';
	import Card from '$lib/components/ui/Card.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	let { data, form } = $props();
	const p = $derived(data.person);
	const sw = (t: string) => siteWords(t, data.terms ?? {});
	const again = $derived(form && !form.saved ? form.values : null);
	const kinds = $derived(
		([['give', 'Goes to somebody else'], ['end', 'Can be stopped'], ['look', 'Look at these yourself']] as const)
			.map(([then, title]) => ({ then, title, list: data.held.filter((h) => h.then === then) }))
			.filter((k) => k.list.length)
	);
	const gives = $derived(data.held.some((h) => h.then === 'give'));
	const acts = $derived(data.held.some((h) => h.then !== 'look'));
</script>

<svelte:head><title>{p.left ? `${p.name} left` : `Remove ${p.name}`} • {data.program.name}</title></svelte:head>

<PageHeader
	title={p.left ? `${p.name} left` : data.mine ? 'Remove yourself' : `Remove ${p.name}`}
	crumbs={[{ href: '/admin/settings', label: 'Settings' }, { href: '/admin/settings/people', label: 'People' }]}
	subtitle={p.left ? `Off the staff since ${dayText(p.left)}. What they did keeps their name.` : 'They can’t sign in any more and are signed out everywhere. What they did keeps their name.'}
/>

{#if form}
	<Notice tone={form.saved && !form.failed.length ? 'ok' : 'error'} focus title={form.message}>
		{#if form.notes.length}<ul>{#each form.notes as n, i (i)}<li>{sw(n)}</li>{/each}</ul>{/if}
		{#if form.failed.length}<p>Not moved, because something went wrong: {form.failed.join(', ')}. It is still listed here: try again.</p>{/if}
	</Notice>
{/if}

<Card title={p.left ? 'Still in their name' : 'What they still hold'} headingId="held-h" weight="main">
	<form method="POST" use:enhance={busy}>
		{#if !data.held.length}<p>Nothing is waiting on {data.mine ? 'you' : p.name}.</p>{/if}
		{#each kinds as k (k.then)}
			<fieldset>
				<legend>{k.title}</legend>
				<ul class="plain">
					{#each k.list as h (h.id)}
						<li>
							{#if k.then === 'look'}<span class="what">{sw(h.label)}</span>
							{:else}<label class="choice" for="h-{h.id}"><input type="checkbox" id="h-{h.id}" name="held" value={h.id} checked={again ? again.held.includes(h.id) : h.ticked !== false} /> <span class="what">{sw(h.label)}</span></label>{/if}
							{#if h.hint}<p class="hint">{sw(h.hint)}</p>{/if}
							{#if h.href}<p class="see"><a href={h.href}>See {h.count === 1 ? 'it' : 'them'} in {h.from}</a></p>{/if}
						</li>
					{/each}
				</ul>
				{#if k.then === 'give'}
					<Field id="to" label="Give the ticked ones to" hint="With nobody chosen, they are left without anyone.">
						{#snippet control(a)}<select name="to" {...a}><option value="">Nobody for now</option>{#each data.others as o (o.id)}<option value={o.id} selected={again?.to === o.id}>{o.name}</option>{/each}</select>{/snippet}
					</Field>
				{/if}
			</fieldset>
		{/each}
		{#if !p.left}
			<label class="choice" for="sure"><input type="checkbox" id="sure" name="sure" value="yes" required /> Yes, remove {data.mine ? 'me' : p.name}</label>
			<div class="acts"><button class="btn danger">Remove {data.mine ? 'me' : p.name}</button><a class="btn quiet" href="/admin/settings/people">Keep {data.mine ? 'my account' : 'them'}</a></div>
		{:else if acts}
			<div class="acts"><button class="btn">{gives ? 'Give or stop the ticked ones' : 'Stop the ticked ones'}</button></div>
		{/if}
	</form>
</Card>

<style>
	fieldset { border: 0; padding: 0; margin: 0 0 var(--space-5); }
	legend { font-weight: 600; padding: 0; margin-bottom: var(--space-2); }
	fieldset ul li { padding: var(--space-1) 0 var(--space-3); border: 0; }
	li p { margin: var(--space-1) 0 0 calc(1.25rem + var(--space-5)); }
	.acts { display: flex; flex-wrap: wrap; gap: var(--space-3); margin-top: var(--space-3); }
</style>
