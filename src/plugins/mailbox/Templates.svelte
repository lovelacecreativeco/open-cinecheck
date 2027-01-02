<script lang="ts">
	// Words somebody writes often, for themselves or for everybody who may open Mailboxes.
	import { enhance } from '$lib/enhance';
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	type T = { id: number; name: string; subject: string; body: string; shared: boolean; mine: boolean; by: string };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(data as { up: { label: string; href: string }; holes: Array<[string, string]>; admin: boolean; templates: T[] });
	const e = $derived((form?.errors ?? {}) as Record<string, string>), v = $derived((form?.values ?? {}) as Record<string, string>);
	const NEW: T = { id: 0, name: '', subject: '', body: '', shared: false, mine: true, by: '' };
</script>

{#snippet one(t: T)}
	{@const mine = !!form?.errors && Number(v.id || 0) === t.id}
	<form method="POST" action="?/save" use:enhance={() => ({ update, result }) => update({ reset: !t.id && result.type === 'success' })}><input type="hidden" name="id" value={t.id || ''} />
		<Field id="name-{t.id}" label="Name" hint="Only for the list." error={mine ? e.name : null}>{#snippet control(a)}<input {...a} type="text" name="name" maxlength="80" required value={mine ? v.name : t.name} />{/snippet}</Field>
		<Field id="subject-{t.id}" label="Subject" optional>{#snippet control(a)}<input {...a} type="text" name="subject" maxlength="300" value={mine ? v.subject : t.subject} />{/snippet}</Field>
		<Field id="body-{t.id}" label="Words" keepHint hint="Filled in when you use it: {d.holes.map(([k, w]) => `${k} (${w.toLowerCase()})`).join(', ')}." error={mine ? e.body : null}>{#snippet control(a)}<textarea {...a} name="body" rows="7" required value={mine ? v.body : t.body}></textarea>{/snippet}</Field>
		<label class="check"><input type="checkbox" name="shared" value="yes" checked={t.shared} /> Everybody who may open Mailboxes can use it</label>
		<div><button class="btn" class:quiet={!!t.id}>{t.id ? 'Save' : 'Add the template'}</button></div>
	</form>
{/snippet}
{#snippet drop(t: T)}<ConfirmDialog action="?/drop" title="Take the template “{t.name}” away?" trigger="Take it away" triggerLabel="Take {t.name} away" confirm="Take it away" quiet small enhance>{t.shared ? 'Everybody loses it. ' : ''}Emails written with it stay as they are.{#snippet fields()}<input type="hidden" name="id" value={t.id} />{/snippet}</ConfirmDialog>{/snippet}

<PageHeader title="Templates" subtitle="Words you write often. Choose one while writing an email." back={d.up} />
{#if form?.message}<Notice tone={form.ok === false ? 'error' : 'ok'} focus>{form.message}</Notice>{/if}
{#if d.templates.length}<ul>{#each d.templates as t (t.id)}<li><details open={!!form?.errors && Number(v.id) === t.id}><summary><strong>{t.name}</strong>{#if t.shared}<span class="pill">Shared{t.mine ? '' : ` by ${t.by}`}</span>{/if}<span class="muted first">{t.subject || t.body.split('\n')[0]}</span></summary>
	{#if t.mine}{@render one(t)}{@render drop(t)}{:else}<p class="words">{t.body}</p>{#if d.admin}{@render drop(t)}{/if}{/if}</details></li>{/each}</ul>
{:else}<EmptyState title="No templates yet">Write one for an email you send every week: a pickup reminder, a thank you, directions to the door.</EmptyState>{/if}
<section aria-labelledby="new"><h2 id="new">A new template</h2>{@render one(NEW)}</section>

<style>
	ul { list-style: none; margin: 0 0 var(--space-6); padding: 0; max-width: 46rem; }
	li { border-bottom: 1px solid var(--line); }
	summary { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); align-items: center; min-height: var(--target); cursor: pointer; }
	details[open] { padding-bottom: var(--space-4); }
	.first { flex: 1 1 10rem; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.words { white-space: pre-wrap; }
	form { display: grid; gap: var(--space-4); max-width: 46rem; padding: var(--space-2) 0 var(--space-3); }
	h2 { margin-top: var(--space-6); font-size: var(--text-md); }
</style>
