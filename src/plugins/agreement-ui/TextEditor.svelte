<script lang="ts">
	// The admin's editor for an agreement's text: a title and the sections ("## Heading" then its words). Saving makes
	// a new version; signatures keep the version they signed.
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Card from '$lib/components/ui/Card.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import SectionText from './SectionText.svelte';
	import RichText from './RichText.svelte';
	import { page } from '$app/state';
	// Only an administrator changes what every borrower signs; the server refuses anyone else too.
	import { lower } from '$lib/terms';
	// The site's own word for a borrower ("student" at a school, "customer" at a rental house).
	const who = $derived(lower((page.data as { terms?: { borrower?: string } }).terms?.borrower || 'borrower'));
	const whoMany = $derived(lower((page.data as { terms?: { borrowers?: string } }).terms?.borrowers || 'borrowers'));
	const admin = $derived((page.data as { staff?: { role?: string } }).staff?.role === 'admin');
	type Text = { version: number; title: string; body: string };
	type Answer = { ok?: boolean; message?: string; errors?: Record<string, string>; kept?: { title: string; body: string } } | null;
	let { text, sections, form, open = false }: { text: Text; sections: { heading: string; body: string }[]; form: Answer; open?: boolean } = $props();
	const saved = $derived(form && 'kept' in form || (form?.message && /version|Nothing changed/.test(form.message)) ? form : null);
</script>

<Card title="The agreement" headingId="text-h">
	<p class="muted">Version {text.version}. Each “## ” heading is one section, and each section is one tick for the {who}.</p>
	{#if saved?.message}<Notice tone={saved.ok ? 'ok' : 'error'} focus>{saved.message}</Notice>{/if}
	<details class="preview" open={(!open && !saved) || undefined}>
		<summary>Read it as {whoMany} see it</summary>
		<h3 class="t">{text.title}</h3>
		{#each sections as s, i (i)}<h4>{s.heading}</h4><SectionText body={s.body} />{/each}
	</details>
	{#if admin}<details class="edit" open={(open || !!saved?.errors) || undefined}>
		<summary>Change the wording</summary>
		<form method="POST" action="?/saveText" use:enhance={busy}>
			<Field id="title" label="Title" error={saved?.errors?.title}>
				{#snippet control(a)}<input type="text" name="title" maxlength="120" required defaultValue={saved?.kept?.title ?? text.title} {...a} />{/snippet}
			</Field>
			<Field id="body" label="Sections" hint="Start each section with a line like “## Taking care of things”. A line starting “- ” is a list item; **bold** and *italic* work too." error={saved?.errors?.body}>
				{#snippet control(a)}<textarea name="body" rows="16" required {...a}>{saved?.kept?.body ?? text.body}</textarea>{/snippet}
			</Field>
			<RichText for="body" />
			<button class="btn">Save as version {text.version + 1}</button>
		</form>
	</details>{:else}<p class="muted">Only an administrator can change the wording.</p>{/if}
</Card>

<style>
	.preview, .edit { margin-top: var(--space-4); }
	.t { margin: var(--space-3) 0; }
	h4 { margin: var(--space-4) 0 var(--space-2); }
	textarea { width: 100%; font-family: var(--mono); font-size: var(--text-sm); }
</style>
