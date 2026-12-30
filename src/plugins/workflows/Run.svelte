<script lang="ts">
	// One run: the drawing with what each step did, what went in and what came out, and what a person can do now.
	import { onMount } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { at } from '$lib/addresses';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import { whenText } from '$lib/format';
	import { moreId, type More } from '$lib/more';
	import Drawing from './Drawing.svelte';
	import type { Drawn, Went } from './draw.ts';
	type Pair = { label: string; text: string };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(
		data as {
			title: string; id: number; flow: { id: number; name: string; on: boolean }; version: number; newest: boolean; as: string;
			may: boolean; status: string; word: string; tone: string; started: string; by: string; about: { text: string; href: string } | null;
			at: string; ended: string | null; took: string; wake: string | null; error: string; parent: number | null; stopped: boolean;
			failedAt: { id: string; title: string } | null; question: { step: number; title: string; more: string; mine: boolean } | null;
			chosen: string; trigger: Pair[]; drawing: Drawn; more: More;
			steps: Array<{ id: number; step: string; title: string; turn: string; how: Went; at: string; took: string; error: string; input: Pair[]; output: Pair[] }>;
			made: Array<{ id: number; name: string; word: string; tone: string }>
		}
	);
	const HOW: Record<Went, [string, string]> = {
		done: ['Done', 'ok'], failed: ['Failed', 'error'], waiting: ['Waiting', 'info'], asked: ['Waiting for an answer', 'warn'],
		begun: ['Broke off', 'error'], would: ['', '']
	};
	const over = $derived(['done', 'failed', 'cancelled', 'skipped'].includes(d.status));
	const post = (name: string) => `?/${name}&id=${d.id}`;
	// While it is under way the page looks again by itself, as long as somebody is looking at it.
	onMount(() => { const t = setInterval(() => { if (['queued', 'running'].includes(d.status) && !document.hidden) void invalidateAll(); }, 5000); return () => clearInterval(t); });
</script>

{#snippet pairs(list: Pair[])}{#if list.length}<dl>{#each list as p, i (i)}<div>{#if p.label}<dt>{p.label}</dt>{/if}<dd>{p.text}</dd></div>{/each}</dl>{:else}<p class="muted small">Nothing.</p>{/if}{/snippet}

<div class="run-page">
<PageHeader title={d.title} back={{ href: at(`/p/workflows/runs?w=${d.flow.id}`), label: 'Runs' }}>
	{#snippet status()}<span class="pill {d.tone}">{d.word}</span>{/snippet}
	{#snippet actions()}<a class="btn quiet" href={at(`/p/workflows/edit?id=${d.flow.id}`)}>Open the editor</a>{#if !over && d.may}<ConfirmDialog action={post('cancel')} title="Stop this run?" trigger="Stop it" confirm="Stop it" quiet><p>What it did so far stays done. The rest is not done.</p>{#snippet fields()}<input type="hidden" name="run" value={d.id} />{/snippet}</ConfirmDialog>{/if}{/snippet}
</PageHeader>

{#if form?.message}<Notice tone={form.ok === false ? 'error' : 'ok'} focus>{form.message}</Notice>{/if}

{#if d.question}
	<section class="ask" aria-labelledby="ask"><h2 id="ask">{d.question.title}</h2>{#if d.question.more}<p>{d.question.more}</p>{/if}
		{#if d.question.mine}<form method="POST" action={post('answer')}><input type="hidden" name="run" value={d.id} /><input type="hidden" name="step" value={d.question.step} /><div class="field"><label for="note">A note (optional)</label><input type="text" id="note" name="note" maxlength="500" /></div><div class="pair"><button class="btn" name="how" value="yes">Yes</button><button class="btn quiet" name="how" value="no">No</button></div></form>
		{:else}<p class="muted">It is somebody else’s to answer.</p>{/if}
		{#if d.wake}<p class="muted small">It stops waiting {whenText(d.wake)}.</p>{/if}</section>
{:else if d.status === 'failed'}
	<Notice tone="error" title={d.failedAt ? (d.stopped ? `“${d.failedAt.title}” ended it, and it counts as failed` : `It failed at “${d.failedAt.title}”`) : 'It failed'}>{d.error || 'It ended there.'}
		{#if d.may && !d.stopped}<form method="POST" action={post('retry')} class="gap"><input type="hidden" name="run" value={d.id} /><button class="btn small" disabled={!d.flow.on}>Go on from there</button> <span class="small">{d.flow.on ? 'What came before it isn’t done again.' : 'The workflow is off. Turn it on first.'}</span></form>{/if}</Notice>
{:else if d.status === 'unsure'}
	<Notice tone="error" title="It broke off in the middle of a call to another system">Nobody here can tell whether the call got there, so it isn’t made again by itself. Look in the other system.
		{#if d.may}<form method="POST" action={post('settle')} class="pair gap"><input type="hidden" name="run" value={d.id} /><button class="btn small" name="got" value="yes">It got there: go on</button><button class="btn quiet small" name="got" value="no">It didn’t: call again</button></form>{/if}</Notice>
{:else if d.status === 'waiting' && d.wake}<Notice tone="info">It waits until {whenText(d.wake)}.</Notice>
{:else if d.status === 'skipped' || (d.status === 'cancelled' && d.error)}<Notice tone="info">{d.error || 'It didn’t start: “Only when” wasn’t so.'}</Notice>{/if}

<dl class="run-facts">
	<div><dt>Started</dt><dd>{whenText(d.at)}<span class="muted">{d.by ? `, by ${d.by}` : d.started ? `, ${d.started.toLowerCase()}` : ''}</span></dd></div>
	{#if d.about}<div><dt>About</dt><dd>{#if d.about.href}<a href={at(d.about.href)}>{d.about.text}</a>{:else}{d.about.text}{/if}</dd></div>{/if}
	<div><dt>{over ? 'Took' : 'So far'}</dt><dd>{d.took}</dd></div>
	<div><dt>Version</dt><dd>{d.version}{d.newest ? '' : ' (a newer one is on)'}<span class="muted">, acts as {d.as}</span></dd></div>
	{#if d.parent}<div><dt>Started by</dt><dd><a href={at(`/p/workflows/run?id=${d.parent}`)}>Run {d.parent}</a></dd></div>{/if}
</dl>

<div class="both">
	<section class="ground" aria-label="The drawing"><Drawing fit drawing={d.drawing} chosen={d.chosen} href={(id) => (id === 'trigger' ? '#did' : `#did-${id}`)} /></section>
	<section id="did" aria-labelledby="did-h"><h2 id="did-h">What it did</h2>
		{#if !d.may}<p class="muted small">What went into each step and came out is shown to those who may publish workflows.</p>{/if}
		<ol class="did">
			{#if d.trigger.length}<li class="done"><details><summary><strong>What started it</strong></summary>{@render pairs(d.trigger)}</details></li>{/if}
			{#each d.steps as s, i (s.id)}{@const first = d.steps.findIndex((x) => x.step === s.step) === i}
				<li class={s.how} id={first ? `did-${s.step}` : undefined}><span id={moreId(i, d.more)}></span>
					{#snippet line()}<strong>{s.title}</strong>{#if s.turn}{' '}<span class="muted small">time {s.turn}</span>{/if}<span class="pill {HOW[s.how][1]}">{HOW[s.how][0]}</span><span class="muted small when">{whenText(s.at)}{s.took && s.took !== 'under a second' ? `, ${s.took}` : ''}</span>{#if s.error}<span class="wrong small">{s.error}</span>{/if}{/snippet}
					{#if d.may}<details open={s.how === 'failed'}><summary>{@render line()}</summary><h3>What went in</h3>{@render pairs(s.input)}<h3>What it gave</h3>{@render pairs(s.output)}</details>
					{:else}<p class="plain">{@render line()}</p>{/if}</li>
			{:else}<li class="muted">Nothing yet.</li>{/each}</ol>
		<ShowMore more={d.more} many="steps" />
		{#if d.made.length}<h2>Workflows it started</h2><ul class="made">{#each d.made as m (m.id)}<li><a href={at(`/p/workflows/run?id=${m.id}`)}>{m.name}, run {m.id}</a> <span class="pill {m.tone}">{m.word}</span></li>{/each}</ul>{/if}
	</section>
</div>
</div>

<style>
	:global(.content:has(.run-page) > main) { max-width: 100rem; }
	.run-facts { display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-6); margin: 0 0 var(--space-4); }
	.run-facts dt { color: var(--muted); font-size: var(--text-sm); }
	.run-facts dd { margin: 0; }
	.ask { margin-bottom: var(--space-4); padding: var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--warn-bg); }
	.ask p { white-space: pre-line; }
	.pair { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.gap { margin-top: var(--space-2); }
	.both { display: grid; grid-template-columns: minmax(0, 1fr) 26rem; gap: var(--space-5); align-items: start; }
	.ground { overflow: auto; max-height: 80vh; border: 1px solid var(--line); border-radius: var(--radius-card); background-color: var(--canvas); background-image: radial-gradient(circle, var(--line) 1px, transparent 1px); background-size: 18px 18px; }
	.did, .made { list-style: none; margin: 0 0 var(--space-4); padding: 0; }
	.did > li { padding: var(--space-1) 0 var(--space-1) var(--space-3); border-top: 1px solid var(--line); border-left: 3px solid var(--line-strong); scroll-margin-top: var(--space-6); }
	.did > li.done { border-left-color: var(--ok); }
	.did > li.failed, .did > li.begun { border-left-color: var(--err); }
	.did > li.asked { border-left-color: var(--warn); }
	.did > li:target { background: var(--quiet); }
	summary, .plain { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-1) var(--space-2); min-height: 2rem; padding: var(--space-1) 0; margin: 0; }
	summary { cursor: pointer; }
	.when { margin-left: auto; }
	.wrong { flex-basis: 100%; color: var(--err); overflow-wrap: anywhere; }
	.small { font-size: var(--text-sm); }
	h3 { margin: var(--space-2) 0 var(--space-1); font-size: var(--text-sm); }
	dl { margin: 0; }
	.did dt { color: var(--muted); font-size: var(--text-xs); }
	.did dd { margin: 0; font-size: var(--text-sm); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 16rem; overflow: auto; }
	.made li { padding: var(--space-1) 0; }
	@media (max-width: 63.99rem) { .both { grid-template-columns: minmax(0, 1fr); } .ground { max-height: none; padding: 0 var(--space-3); } }
</style>
