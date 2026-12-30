<script lang="ts">
	// One automatic email: its words and its switch. Plain forms: works without JavaScript.
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { busy } from '$lib/busy';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	let { data, form } = $props();
	const e = $derived(data.email);
	const f = $derived(form as { errors?: { subject?: string; body?: string }; subject?: string; body?: string; on?: boolean } | null);
</script>

<svelte:head><title>{e.label} • {data.program.name}</title></svelte:head>

<PageHeader title={e.label} crumbs={[{ href: '/admin/settings', label: 'Settings' }, { href: '/admin/settings/email', label: 'Email' }, { href: '/admin/settings/email/automatic', label: 'Automatic emails' }]}>
	{#snippet sub()}{e.when}. Goes to: {e.to.charAt(0).toLowerCase() + e.to.slice(1)}.{/snippet}
</PageHeader>

{#if f?.errors}<Notice tone="error" focus><p>Not saved. Check what is marked below.</p></Notice>
{:else if page.url.searchParams.has('saved')}<Notice tone="ok" focus><p>Saved.</p></Notice>{/if}

{#key (f ? 'f' : '') + e.subject + e.body + e.on}
	<form method="POST" action="?/save" use:enhance={busy} data-keep class="card">
		<div class="field"><label class="check" for="on"><input type="checkbox" id="on" name="on" value="yes" defaultChecked={f?.on ?? e.on} aria-describedby={e.without ? 'without' : undefined} /> Send this email</label>
			{#if e.without}<p class="hint" id="without">{e.without}</p>{/if}
		</div>
		<Field id="subject" label="Subject" error={f?.errors?.subject}>
			{#snippet control(a)}<input name="subject" type="text" {...a} maxlength="200" required defaultValue={f?.subject ?? e.subject} autocomplete="off" />{/snippet}
		</Field>
		<Field id="body" label="Email" error={f?.errors?.body}>
			{#snippet control(a)}<textarea name="body" {...a} rows={Math.min(24, Math.max(8, e.body.split('\n').length + 2))} required defaultValue={f?.body ?? e.body}></textarea>{/snippet}
		</Field>
		<h2 class="small-h">What you can put in</h2>
		<p class="hint">Each is replaced when the email is written. A line of its own with nothing to say is left out.</p>
		<dl class="holes">
			{#each e.placeholders as p (p.key)}<div><dt><code>{`{{${p.key}}}`}</code></dt><dd>{p.label}</dd></div>{/each}
		</dl>
		<button class="btn">Save</button>
	</form>
{/key}
{#if e.custom}
	<form method="POST" action="?/reset" use:enhance={busy}><button class="btn quiet">Go back to our words</button></form>
{/if}

<style>
	.holes { margin: 0 0 var(--space-4); }
	.holes div { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); padding: var(--space-1) 0; }
	.holes dt { min-width: 9rem; }
	.holes dd { margin: 0; }
	.small-h { font-size: 1rem; margin: 0; }
</style>
