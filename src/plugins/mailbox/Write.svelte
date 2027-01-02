<script lang="ts">
	// Writing an email: a new one, an answer, one passed on, or a draft from before.
	import { enhance } from '$lib/enhance';
	import { bytesWords } from '$lib/images';
	import Field from '$lib/components/ui/Field.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(
		data as {
			title: string; up: { label: string; href: string }; box: { id: number; address: string };
			boxes: Array<{ id: number; address: string }>; fixed: boolean;
			values: { to: string; cc: string; bcc: string; subject: string; body: string; answers: number | null; draft: number | null; carry: string[] };
			carried: Array<{ key: string; name: string; size: number }>; problem: string; lost: boolean; once: string;
			templates: Array<{ id: number; name: string; shared: boolean }>; template: number | null; keep: Array<[string, string]>;
			saved: boolean
		}
	);
	const v = $derived({ ...d.values, ...((form?.values ?? {}) as Record<string, string>) } as { to: string; cc: string; bcc: string; subject: string; body: string; once?: string }),
		e = $derived((form?.errors ?? {}) as Record<string, string>);
	const carry = $derived(form?.values ? String((form.values as Record<string, string>).carry ?? '').split(' ') : d.values.carry);
	let busy = $state(''), dirty = $state(false);
	const lines = $derived(Math.min(28, Math.max(12, v.body.split('\n').length + 3)));
</script>

<svelte:window onbeforeunload={(x) => { if (dirty && !busy) x.preventDefault(); }} />
<PageHeader title={d.title} back={d.up} />
{#if form?.message}<Notice tone={form.ok === false ? 'error' : 'ok'} focus>{form.message}</Notice>{:else if d.saved}<Notice tone="ok" focus>The draft is saved with your drafts, here and in your other mail programs.</Notice>{/if}
{#if d.problem}<Notice tone="warn">What you are answering couldn’t be fetched: {d.problem}</Notice>{/if}
{#if d.lost}<Notice tone="info">This draft was made with colors or pictures in another program. Here it is plain words, and saving or sending it keeps only those.</Notice>{/if}
{#if d.templates.length}<form method="GET" class="template">{#each d.keep as [k, x] (k)}<input type="hidden" name={k} value={x} />{/each}<label for="template">Begin with</label><select id="template" name="template"><option value="">Nothing</option>{#each d.templates as t (t.id)}<option value={t.id} selected={t.id === d.template}>{t.name}{t.shared ? ' (shared)' : ''}</option>{/each}</select><button class="btn quiet">Use it</button></form>{/if}

{#key `${d.template}:${d.box.id}:${d.values.draft}`}
<form method="POST" enctype="multipart/form-data" action="?/send" class="write" oninput={() => (dirty = true)} use:enhance={({ submitter }) => { busy = (submitter as HTMLButtonElement)?.value ?? 'send'; return async ({ update }) => { await update({ reset: false }); busy = ''; if (form?.ok !== false) dirty = false; }; }}>
	<input type="hidden" name="once" value={v.once ?? d.once} /><input type="hidden" name="answers" value={d.values.answers ?? ''} /><input type="hidden" name="draft" value={d.values.draft ?? ''} />
	{#if d.boxes.length > 1 && !d.fixed}<Field id="box" label="From">{#snippet control(a)}<select {...a} name="box">{#each d.boxes as b (b.id)}<option value={b.id} selected={b.id === d.box.id}>{b.address}</option>{/each}</select>{/snippet}</Field>{:else}<input type="hidden" name="box" value={d.box.id} /><p class="from muted">From {d.box.address}</p>{/if}
	<Field id="to" label="To" error={e.to}>{#snippet control(a)}<input {...a} type="text" name="to" autocomplete="off" inputmode="email" value={v.to} />{/snippet}</Field>
	<details class="more" open={!!(v.cc || v.bcc || e.cc || e.bcc)}><summary>Copies (Cc, Bcc)</summary>
		<Field id="cc" label="Cc" error={e.cc} optional>{#snippet control(a)}<input {...a} type="text" name="cc" autocomplete="off" value={v.cc} />{/snippet}</Field>
		<Field id="bcc" label="Bcc" hint="Nobody else sees these people." error={e.bcc} optional>{#snippet control(a)}<input {...a} type="text" name="bcc" autocomplete="off" value={v.bcc} />{/snippet}</Field></details>
	<Field id="subject" label="Subject">{#snippet control(a)}<input {...a} type="text" name="subject" maxlength="300" value={v.subject} />{/snippet}</Field>
	<Field id="body" label="Email" error={e.body}>{#snippet control(a)}<textarea {...a} name="body" rows={lines} value={v.body}></textarea>{/snippet}</Field>
	{#if d.carried.length}<Field legend="Files that go along">{#each d.carried as f (f.key)}<label class="check"><input type="checkbox" name="carry" value={f.key} checked={carry.includes(f.key)} /> {f.name} <span class="muted">{bytesWords(f.size)}</span></label>{/each}</Field>{/if}
	<Field id="files" label="Add files" hint="Up to 10, 25 MB together." error={e.files} optional>{#snippet control(a)}<input {...a} type="file" name="files" multiple />{/snippet}</Field>
	<div class="do"><button class="btn" value="send" disabled={!!busy}>{busy === 'send' ? 'Sending…' : 'Send'}</button><button class="btn quiet" value="draft" formaction="?/draft" disabled={!!busy}>{busy === 'draft' ? 'Saving…' : 'Save as a draft'}</button><button class="btn quiet" value="discard" formaction="?/discard" formnovalidate disabled={!!busy}>{d.values.draft ? 'Throw the draft away' : 'Leave without sending'}</button></div>
</form>
{/key}

<style>
	.write { display: grid; gap: var(--space-4); max-width: 46rem; }
	.write :global(textarea), .write :global(input[type='text']) { max-width: none; }
	.from { margin: 0; }
	.more { display: grid; gap: var(--space-3); }
	.do { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.template { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; margin-bottom: var(--space-4); }
	.template select { width: auto; max-width: 100%; min-width: 0; }
</style>
