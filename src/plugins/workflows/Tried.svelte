<!-- @component
What trying a workflow came to: one sentence, then every email, notice and question it would send as the person would
get it, then each step behind a fold. The focus goes to the sentence, so the answer is in sight at every size.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `tried` | `TriedNow` | required | What `triedView` in `editor.ts` gives. |

It takes no snippets.

```svelte
<Tried tried={data.tried} />
```
-->
<script lang="ts" module>
	export type Pair = { label: string; text: string };
	export type Out = { kind: string; to: string[]; title: string; text: string; paper?: string };
	export type TriedNow = {
		starts: boolean; why: string[]; sum: string; end: string; on: string;
		rows: Array<{ id: string; title: string; turn: string; how: 'done' | 'would' | 'failed'; says: string; input: Pair[]; output: Pair[]; would?: Out }>
	};
</script>
<script lang="ts">
	import Icon, { type IconName } from '$lib/components/Icon.svelte';
	let { tried }: { tried: TriedNow } = $props();
	const FIRST = 5;
	const LOOK: Record<string, [IconName, string]> = {
		email: ['mail', 'Email'], notice: ['bell', 'Under the bell'], question: ['hand', 'A question'], chat: ['chat', 'A message'],
		call: ['plug', 'A call'], change: ['action', 'A change'], start: ['flow', 'Starts'], wait: ['clock', 'Waits']
	};
	const outs = $derived(tried.rows.flatMap((r, i) => (r.would && r.would.kind !== 'wait' ? [{ ...r.would, step: r.title, key: i }] : [])));
	const failed = $derived(tried.rows.filter((r) => r.how === 'failed'));
</script>

{#snippet pairs(list: Pair[], none: string)}{#if list.length}<dl class="pairs">{#each list as p, i (i)}<div>{#if p.label}<dt>{p.label}</dt>{/if}<dd>{p.text}</dd></div>{/each}</dl>{:else}<p class="muted small">{none}</p>{/if}{/snippet}
{#snippet out(o: (typeof outs)[number])}
	<li class="out">
		<p class="kind"><Icon name={LOOK[o.kind]?.[0] ?? 'bolt'} /><span>{LOOK[o.kind]?.[1] ?? o.kind}{#if o.to.length}{' to '}<strong>{o.to.join(', ')}</strong>{/if}</span></p>
		{#if o.title}<p class="subject">{o.title}</p>{/if}
		{#if o.text}<p class="words">{o.text}</p>{/if}
		{#if o.paper}<p class="muted small">With {o.paper}</p>{/if}
	</li>
{/snippet}

<section class="tried" aria-labelledby="tried">
	<h3 id="tried" tabindex="-1">{tried.sum}</h3>
	<p class="muted small">{tried.on ? `Tried with ${tried.on}. ` : ''}Nothing was sent or changed.{#if tried.end}{' '}<strong>{tried.end}</strong>{/if}</p>
	{#if !tried.starts}<ul>{#each tried.why as w, i (i)}<li>{w}</li>{/each}</ul>{/if}
	{#each failed as r, i (i)}<p class="wrong"><Icon name="alert" /><span><strong>{r.title}</strong> {r.says || 'It would fail here.'}</span></p>{/each}
	{#if outs.length}
		<ul class="outs">{#each outs.slice(0, FIRST) as o (o.key)}{@render out(o)}{/each}</ul>
		{#if outs.length > FIRST}<details><summary>And {outs.length - FIRST} more</summary><ul class="outs">{#each outs.slice(FIRST) as o (o.key)}{@render out(o)}{/each}</ul></details>{/if}
	{/if}
	{#if tried.rows.length}
		<details class="all"><summary>Every step ({tried.rows.length})</summary>
			<ol>{#each tried.rows as r, i (i)}<li class={r.how}><details><summary><span>{r.title}{#if r.turn}{' '}<span class="muted">({r.turn})</span>{/if}</span><span class="why">{r.says || (r.how === 'failed' ? 'It would fail here.' : 'Done.')}</span></summary><h4>What went in</h4>{@render pairs(r.input, 'Nothing.')}<h4>What it gave</h4>{@render pairs(r.output, 'Nothing.')}</details></li>{/each}</ol></details>
	{/if}
</section>

<style>
	.tried { margin-top: var(--space-4); }
	h3 { margin: 0 0 var(--space-1); font-size: var(--text-md); line-height: 1.35; scroll-margin-top: 5.5rem; overflow-wrap: anywhere; }
	/* It takes the focus only to be read out and in sight: nothing on it can be pressed. */
	h3:focus { outline: none; }
	h4 { margin: var(--space-2) 0 var(--space-1); font-size: var(--text-sm); }
	p { margin: 0; }
	.small { font-size: var(--text-sm); }
	.outs, ol { list-style: none; margin: var(--space-3) 0 0; padding: 0; display: grid; gap: var(--space-3); }
	.out { padding: var(--space-3) var(--space-4); border: 1px solid var(--card-line); border-radius: var(--radius-card); background: var(--panel); box-shadow: var(--card-shadow); min-width: 0; overflow-wrap: anywhere; }
	.kind { display: flex; gap: var(--space-2); align-items: baseline; color: var(--muted); font-size: var(--text-sm); }
	.kind strong { color: var(--text); }
	.kind :global(.icon) { flex: none; translate: 0 0.15em; }
	.subject { margin-top: var(--space-2); font-weight: var(--weight-semibold); }
	.words { margin-top: var(--space-2); white-space: pre-line; }
	.wrong { display: flex; gap: var(--space-2); align-items: baseline; margin-top: var(--space-2); color: var(--err); font-size: var(--text-sm); }
	.all { margin-top: var(--space-4); border-top: 1px solid var(--line); }
	summary { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-2); min-height: 2rem; cursor: pointer; font-weight: var(--weight-semibold); list-style: none; }
	summary::-webkit-details-marker { display: none; }
	summary::before { content: ''; flex: none; width: 0.4rem; height: 0.4rem; margin-right: 0.125rem; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(-45deg); }
	details[open] > summary::before { transform: rotate(45deg); }
	ol { gap: 0; margin-top: 0; }
	ol > li { border-top: 1px solid var(--line); padding: var(--space-1) 0; }
	ol > li.failed { color: var(--err); }
	.why { flex-basis: 100%; padding-left: 1rem; color: var(--muted); font-size: var(--text-sm); font-weight: var(--weight-regular); overflow-wrap: anywhere; }
	.pairs { margin: 0; }
	.pairs > div { padding: 0.125rem 0; }
	.pairs dt { color: var(--muted); font-size: var(--text-xs); }
	.pairs dd { margin: 0; font-size: var(--text-sm); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 14rem; overflow: auto; }
	@media (pointer: coarse), (max-width: 40rem) { summary { min-height: var(--target); } }
</style>
