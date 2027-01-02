<script lang="ts">
	// A person's labels: a name, a color, and which emails get it by themselves.
	import { enhance } from '$lib/enhance';
	import { at } from '$lib/addresses';
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	type Rule = { from?: string; subject?: string; words?: string; files?: boolean; bulk?: boolean };
	type Label = { id: number; name: string; tone: string; rule: Rule; acts: string[]; count: number; ruled: boolean; fits: number };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(data as { up: { label: string; href: string }; tones: string[]; acts: Array<{ key: string; label: string }>; looked: number; any: boolean; labels: Label[] });
	const e = $derived((form?.errors ?? {}) as Record<string, string>), v = $derived((form?.values ?? {}) as Record<string, string>);
	const TONE: Record<string, string> = { blue: 'Blue', teal: 'Teal', violet: 'Violet', pink: 'Pink', gold: 'Gold' };
	const NEW: Label = { id: 0, name: '', tone: 'blue', rule: {}, acts: [], count: 0, ruled: false, fits: 0 };
</script>

{#snippet one(l: Label)}
	{@const mine = !!form?.errors && Number(v.id || 0) === l.id}
	<form method="POST" action="?/save" use:enhance={() => ({ update, result }) => update({ reset: !l.id && result.type === 'success' })}><input type="hidden" name="id" value={l.id || ''} />
		<div class="fields-grid">
			<Field id="name-{l.id}" label="Name" error={mine ? e.name : null}>{#snippet control(a)}<input {...a} type="text" name="name" maxlength="40" required value={mine ? v.name : l.name} />{/snippet}</Field>
			<Field id="tone-{l.id}" label="Color">{#snippet control(a)}<select {...a} name="tone">{#each d.tones as t (t)}<option value={t} selected={t === l.tone}>{TONE[t] ?? t}</option>{/each}</select>{/snippet}</Field>
		</div>
		<fieldset><legend>Goes on by itself when</legend><p class="muted small">Every box that is filled in has to fit. Several words with commas between them: any of them will do. Leave all empty to put it on by hand.</p>
			<div class="fields-grid">
				<Field id="from-{l.id}" label="It comes from" optional error={mine ? e.from : null}>{#snippet control(a)}<input {...a} type="text" name="from" maxlength="300" placeholder="@example.org, Jo Lee" value={mine ? v.from : (l.rule.from ?? '')} />{/snippet}</Field>
				<Field id="subject-{l.id}" label="The subject has" optional>{#snippet control(a)}<input {...a} type="text" name="subject" maxlength="300" placeholder="invoice, receipt" value={mine ? v.subject : (l.rule.subject ?? '')} />{/snippet}</Field>
				<Field id="words-{l.id}" label="The subject or first words have" optional>{#snippet control(a)}<input {...a} type="text" name="words" maxlength="300" value={mine ? v.words : (l.rule.words ?? '')} />{/snippet}</Field>
			</div>
			<label class="check"><input type="checkbox" name="files" value="yes" checked={l.rule.files} /> It has a file</label>
			<label class="check"><input type="checkbox" name="bulk" value="yes" checked={l.rule.bulk} /> It went to a list, or a machine wrote it</label></fieldset>
		<fieldset><legend>And then</legend>{#each d.acts as a (a.key)}<label class="check"><input type="checkbox" name="acts" value={a.key} checked={l.acts.includes(a.key)} /> {a.label}</label>{/each}
			<p class="muted small">Told workflows get who wrote, the subject and the first words, and so does the activity record, which administrators read. Nothing is told without this.</p></fieldset>
		<label class="check"><input type="checkbox" name="here" value="yes" /> Put it on what is in the inbox now too</label>
		<div><button class="btn" class:quiet={!!l.id}>{l.id ? 'Save' : 'Add the label'}</button></div>
	</form>
{/snippet}

<PageHeader title="Labels" subtitle="Your own, on whole conversations. Nobody else sees them." back={d.up} />
{#if form?.message}<Notice tone={form.ok === false ? 'error' : 'ok'} focus>{form.message}</Notice>{/if}
{#if d.labels.length}<ul class="labels">{#each d.labels as l (l.id)}<li><details open={!!form?.errors && Number(v.id) === l.id}><summary><span class="pill {l.tone}">{l.name}</span><span class="muted">{l.count} {l.count === 1 ? 'conversation' : 'conversations'}{l.ruled ? `. Its rule fits ${l.fits} of the last ${d.looked} emails` : '. Put on by hand'}</span></summary>{@render one(l)}<ConfirmDialog action="?/drop" title="Take the label “{l.name}” away?" trigger="Take it away" triggerLabel="Take {l.name} away" confirm="Take it away" quiet small enhance>It comes off every conversation. The emails stay as they are.{#snippet fields()}<input type="hidden" name="id" value={l.id} />{/snippet}</ConfirmDialog></details></li>{/each}</ul>
{:else}<EmptyState title="No labels yet">{d.any ? 'Make one for a kind of email you look for often: quotes, one client, receipts.' : 'They go on the conversations of a connected mailbox.'}{#snippet action()}{#if !d.any}<a class="btn" href={at('/p/mailbox')}>Connect a mailbox</a>{/if}{/snippet}</EmptyState>{/if}
<section aria-labelledby="new"><h2 id="new">A new label</h2>{@render one(NEW)}</section>

<style>
	.labels { list-style: none; margin: 0 0 var(--space-6); padding: 0; max-width: 52rem; }
	.labels li { border-bottom: 1px solid var(--line); }
	.labels details > summary { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); align-items: center; min-height: var(--target); cursor: pointer; }
	.labels details[open] { padding-bottom: var(--space-4); }
	form { display: grid; gap: var(--space-4); max-width: 52rem; padding: var(--space-2) 0 var(--space-3); }
	fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
	legend { padding: 0; font-weight: var(--weight-semibold); }
	.small { font-size: var(--text-sm); }
	h2 { margin-top: var(--space-6); font-size: var(--text-md); }
</style>
