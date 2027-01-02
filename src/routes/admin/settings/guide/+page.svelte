<script lang="ts">
	// The set-up guide: suggestions waiting for a yes first, then the questions. Plain forms: works without JavaScript.
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import { whenText } from '$lib/format';
	let { data, form } = $props();
	type F = { which?: string; ok?: boolean; message?: string; answers?: Record<string, string | string[]> } | null;
	const f = $derived(form as F);
	const had = (q: string, v: string) => ([] as string[]).concat(f?.answers?.[q] ?? []).includes(v);
	const at = (t: string | null) => (t ? whenText(t) : '');
</script>

<svelte:head><title>Set-up guide • {data.program.name}</title></svelte:head>

<PageHeader title="Set-up guide" crumbs={[{ href: '/admin/settings', label: 'Settings' }]}>
	{#snippet sub()}Answer a few questions about how your place works, see what that would change, and choose which changes to make. Nothing changes until you press Apply, and nothing you have is removed.{/snippet}
</PageHeader>

{#if f?.message}<Notice tone={f.ok ? 'ok' : 'error'} focus><p>{f.message}</p></Notice>{/if}

{#each data.open as p (p.id)}
	<Card title={p.id === data.fresh ? 'What your answers would change' : `Suggested by ${p.source}`} headingId="suggestion-{p.id}">
		<p class="muted">{p.id === data.fresh ? 'Untick anything you don’t want.' : `${at(p.created_at)}. Untick anything you don’t want.`}</p>
		{#if p.summary}<p class="summary">{p.summary}</p>{/if}
		<form method="POST" action="?/apply" use:enhance={busy}>
			<input type="hidden" name="id" value={p.id} />
			<ul class="changes">
				{#each p.changes as c (c.n)}
					<li>
						{#if c.problem}
							<p class="off">Can’t be made any more: {c.problem}</p>
						{:else if c.same}
							<p class="off">{c.label}: already {c.to}</p>
						{:else}
							<label for="c-{p.id}-{c.n}">
								<input type="checkbox" id="c-{p.id}-{c.n}" name="change" value={c.n} checked disabled={!data.isAdmin} />
								<span class="what">
									{#if c.change.kind === 'install'}<strong>Install {c.label}</strong><span class="muted">{c.about}</span>
									{:else}<strong>{c.label}</strong><span class="muted">{c.from} → <b>{c.to}</b></span>{/if}
								</span>
							</label>
						{/if}
					</li>
				{/each}
			</ul>
			{#if data.isAdmin}
				<div class="acts">
					<button class="btn">Apply the ticked changes</button>
					<button class="btn quiet" formaction="?/dismiss">Dismiss</button>
				</div>
			{:else}<p class="hint">Only an administrator can apply this.</p>{/if}
		</form>
	</Card>
{/each}

{#if data.isAdmin}
	<Card title="How does your place work?" headingId="ask-h">
		<form method="POST" action="?/ask" use:enhance={busy} class="ask">
			{#each data.questions as q (q.id)}
				<fieldset aria-describedby={q.hint ? `h-${q.id}` : undefined}>
					<legend>{q.ask}</legend>
					{#if q.hint}<p class="hint" id="h-{q.id}">{q.hint}</p>{/if}
					<div class="opts">
						{#each q.options as o (o.value)}
							<label class="choice" for="q-{q.id}-{o.value}"><input type={q.many ? 'checkbox' : 'radio'} id="q-{q.id}-{o.value}" name={q.id} value={o.value} checked={had(q.id, o.value)} /> {o.label}</label>
						{/each}
					</div>
				</fieldset>
			{/each}
			<p class="hint">Leave out any question that doesn’t fit.</p>
			<div class="acts"><button class="btn">See what would change</button></div>
		</form>
	</Card>
{/if}

{#if data.decided.length}
	<Fold title="Decided" note={String(data.decided.length)}>
		<ul class="past">
			{#each data.decided as p (p.id)}
				<li>
					<strong>{p.status === 'applied' ? 'Applied' : 'Dismissed'}</strong> {at(p.decided_at)}{p.decided_by ? ` by ${p.decided_by}` : ''} <span class="muted">(suggested by {p.source})</span>
					{#if p.result}<ul>{#each p.result.split('\n') as line, i (i)}<li>{line}</li>{/each}</ul>{/if}
				</li>
			{/each}
		</ul>
	</Fold>
{/if}

<style>
	.summary { white-space: pre-line; max-width: 65ch; }
	.changes, .past { list-style: none; margin: 0 0 var(--space-4); padding: 0; }
	.changes li { border-bottom: 1px solid var(--line); }
	.changes label { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--space-3); align-items: start; min-height: var(--target); padding: var(--space-2) 0; cursor: pointer; }
	.what { display: grid; gap: 0.125rem; overflow-wrap: anywhere; }
	.what b { color: var(--text); font-weight: var(--w-emph); }
	.off { margin: 0; padding: var(--space-2) 0; color: var(--muted); }
	.ask { display: grid; gap: var(--field-gap) var(--space-6); }
	@media (min-width: 64rem) { .ask { grid-template-columns: 1fr 1fr; } .ask > :is(.hint, .acts) { grid-column: 1 / -1; margin: 0; } }
	fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
	legend { padding: 0; font-weight: var(--w-emph); }
	.opts { display: grid; margin-top: var(--space-1); }
	.opts .choice { margin: 0; padding: 0; min-height: var(--target); align-items: center; }
	.acts { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
	.past { display: grid; gap: var(--space-3); }
</style>
