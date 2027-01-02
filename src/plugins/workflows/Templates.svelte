<script lang="ts">
	// Workflows that are ready to use, by what they are for. Looking at one shows its drawing; using it makes a draft.
	import { at } from '$lib/addresses';
	import Icon from '$lib/components/Icon.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Tabs from '$lib/components/ui/Tabs.svelte';
	import Drawing from './Drawing.svelte';
	import Tried, { type TriedNow } from './Tried.svelte';
	import type { Drawn } from './draw.ts';
	import { afterNavigate } from '$app/navigation';
	type Ready = { id: string; group: string; title: string; does: string; asks: string; starts: string; icon: string; steps: number; missing: string[] };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(
		data as {
			group: string; q: string; groups: Array<{ name: string; count: number }>; total: number; list: Ready[];
			see: (Ready & { list: string[]; drawing: Drawn; tried: TriedNow | null; next: string; ready: boolean }) | null
		}
	);
	// The answer to a try has the focus, and is in sight.
	afterNavigate(() => { if (d.see?.tried) document.querySelector<HTMLElement>('#tried')?.focus(); });
	const here = (more: Record<string, string>) => `?${new URLSearchParams(Object.entries({ group: d.group, q: d.q, ...more }).filter(([, v]) => v))}`;
</script>

{#snippet use(t: Ready, small: boolean, first = false)}<form method="POST" action="?/use">
	<input type="hidden" name="template" value={t.id} />
	<button class="btn" class:small class:quiet={first}>{first ? 'Change it first' : 'Use it'}<span class="sr-only">: {t.title}</span></button>
</form>{/snippet}
{#snippet turnOn(id: string)}<form method="POST" action="?/use"><input type="hidden" name="template" value={id} /><input type="hidden" name="on" value="yes" /><button class="btn">Turn it on</button></form>{/snippet}

<div class="page-in" class:seeing={!!d.see}>
{#if d.see}
	{@const s = d.see}
	<PageHeader title={s.title} back={{ href: at(`/p/workflows/templates${here({}).length > 1 ? here({}) : ''}`), label: 'Ready to use' }} subtitle={s.does}>{#snippet actions()}{#if !s.missing.length}<a class="btn quiet" href="{here({ see: s.id, try: '1' })}#tried">{s.tried ? 'Try it again' : 'Try it now'}</a>{/if}{#if s.tried && s.ready}{@render use(s, false, true)}{@render turnOn(s.id)}{:else}{@render use(s, false)}{/if}{/snippet}</PageHeader>
	{#if form?.message}<Notice tone="error" focus>{form.message}</Notice>{/if}
	{#if s.missing.length}<Notice tone="warn">It leans on {s.missing.join(' and ')}, which {s.missing.length === 1 ? 'isn’t' : 'aren’t'} installed. You can use it, and publish it once {s.missing.length === 1 ? 'that is' : 'those are'}.</Notice>{/if}
	{#if s.tried}<div class="outcome"><Tried tried={s.tried} />
		{#if s.ready}<div class="on-now">{@render turnOn(s.id)}<p class="muted small">{s.next} It acts as you. On its page you can run it once now, change it or turn it off.</p></div>{/if}</div>{/if}
	<div class="both"><div class="ground"><Drawing fit drawing={s.drawing} /></div>
		<div><h2>Step by step</h2><ol>{#each [s.starts, ...s.list] as w, i (i)}<li>{w}</li>{/each}</ol>
			<h2>What you still do</h2><ul>{#if s.asks}<li>{s.asks}</li>{/if}{#if s.tried && s.ready}<li>Press Turn it on, or Change it first. Until then nothing happens.</li>{:else}<li>Look it over and try it.</li><li>Press Publish. Until then nothing happens.</li>{/if}</ul></div></div>
{:else}
	<PageHeader title="Ready to use" back={{ href: at('/p/workflows'), label: 'Workflows' }} subtitle="Use one and it becomes a draft of your own, to change as you like. Nothing happens until you publish it." />
	{#if form?.message}<Notice tone="error" focus>{form.message}</Notice>{/if}
	<div class="over"><Tabs label="What they are for" variant="filter" tabs={[{ href: here({ group: '' }), label: 'All', count: d.total, current: !d.group }, ...d.groups.map((g) => ({ href: here({ group: g.name }), label: g.name, count: g.count, current: g.name === d.group }))]} />
		<form method="GET" role="search">{#if d.group}<input type="hidden" name="group" value={d.group} />{/if}<label for="q" class="sr-only">Find one</label><input type="search" id="q" name="q" value={d.q} placeholder="Find one" /></form></div>
	{#if d.list.length}<ul class="cards">{#each d.list as t (t.id)}<li>
		<div class="top"><span class="sign"><Icon name={t.icon as 'bolt'} /></span><div><h2><a href={here({ see: t.id })}>{t.title}</a></h2><p class="muted small">{t.starts}</p></div></div>
		<p class="does">{t.does}</p>{#if t.missing.length}<p class="small muted">Needs {t.missing.join(' and ')}</p>{/if}
		<div class="foot"><span class="muted small">{t.steps} {t.steps === 1 ? 'step' : 'steps'}</span>{@render use(t, true)}</div></li>{/each}</ul>
	{:else}<EmptyState title="Nothing by that name">Try fewer words, or look under All.</EmptyState>{/if}
{/if}
</div>

<style>
	:global(.content:has(.seeing) > main) { max-width: 90rem; }
	.over { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; justify-content: space-between; margin-bottom: var(--space-4); }
	.over form { flex: 0 1 16rem; }
	.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr)); gap: var(--space-3); list-style: none; margin: 0; padding: 0; }
	.cards li { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-4); border: 1px solid var(--card-line); border-radius: var(--radius-card); background: var(--panel); box-shadow: var(--card-shadow); }
	.top { display: flex; gap: var(--space-3); }
	.top h2 { margin: 0; font-size: var(--text-md); }
	.top h2 a { color: var(--text); text-decoration: none; }
	.top h2 a:hover { text-decoration: underline; }
	.cards p { margin: 0; }
	.does { flex: 1 1 auto; }
	.sign { display: grid; place-items: center; flex: none; width: 2.25rem; height: 2.25rem; border-radius: var(--radius); background: var(--quiet); }
	.foot { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding-top: var(--space-2); border-top: 1px solid var(--line); }
	.small { font-size: var(--text-sm); }
	.outcome { max-width: 46rem; margin-bottom: var(--space-6); }
	.on-now { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); margin-top: var(--space-4); }
	.on-now p { flex: 1 1 16rem; margin: 0; }
	.both { display: grid; grid-template-columns: minmax(0, 1fr) 20rem; gap: var(--space-5); align-items: start; }
	.ground { overflow: auto; border: 1px solid var(--line); border-radius: var(--radius-card); background-color: var(--canvas); background-image: radial-gradient(circle, var(--line) 1px, transparent 1px); background-size: 18px 18px; }
	@media (max-width: 63.99rem) { .both { grid-template-columns: minmax(0, 1fr); } .ground { padding: 0 var(--space-3); } }
</style>
