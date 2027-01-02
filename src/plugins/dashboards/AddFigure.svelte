<!-- @component
"Add to this dashboard": every figure this person may see, by section or by words, each as a number, over time or by what it
can be told apart by; then the lists, the goals, notes and headings. Its sections and search are links and a form.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `kinds` | `Kind[]` | required | What may be added (`kindsFor` in `boards.ts`). |
| `place` | `Place` | required | The addresses of the dashboard. |
| `board` | `string` | required | The dashboard's key, kept in the links. |
| `section` | `string` | `''` | The section chosen in the address, or none. |
| `q` | `string` | `''` | The words looked for. |
| `quiet` | `SubmitFunction` | required | How its small forms are sent without the page moving. |

It takes no snippets.

```svelte
<AddFigure kinds={d.kinds} {place} board="4" {quiet} />
```
-->
<script lang="ts">
	import { enhance } from '$lib/enhance';
	import type { SubmitFunction } from '$app/forms';
	import type { Place } from '$lib/widgets';
	import Icon from '$lib/components/Icon.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	type Kind = { key: string; title: string; about: string; icon: string; section: string; of: string };
	let { kinds, place, board, section = '', q = '', quiet }: { kinds: Kind[]; place: Place; board: string; section?: string; q?: string; quiet: SubmitFunction } = $props();
	let typed = $derived(q), added = $state('');
	const words = $derived(typed.toLowerCase().split(/\s+/).filter(Boolean));
	/** One line for each figure, with the ways to show it. */
	const rows = $derived.by(() => {
		const out = new Map<string, { section: string; of: string; about: string; ways: Array<{ key: string; label: string }> }>();
		for (const k of kinds) {
			const id = `${k.section}/${k.of}`, at = out.get(id) ?? { section: k.section, of: k.of, about: k.about, ways: [] }, kind = k.key.slice(0, k.key.indexOf('.'));
			at.ways.push({ key: k.key, label: kind === 'number' ? 'As a number' : kind === 'over' ? 'Over time' : kind === 'by' ? k.title.slice(k.of.length + 1).replace(/^by/, 'By') : 'As it is' });
			out.set(id, at);
		}
		return [...out.values()];
	});
	const sections = $derived([...new Set(rows.map((r) => r.section))]);
	const chosen = $derived(words.length ? '' : sections.includes(section) ? section : '');
	const shown = $derived(
		sections.map((s) =>
			({
				name: s,
				list: rows.filter((r) =>
					r.section === s && (!chosen || s === chosen) && words.every((w) => `${r.of} ${r.about} ${r.section} ${r.ways.map((x) => x.label).join(' ')}`.toLowerCase().includes(w)))
			})).filter((s) => s.list.length)
	);
	const link = (s: string) => `?${new URLSearchParams({ board, edit: 'add', ...(s ? { section: s } : {}) })}`;
	const send = (name: string): SubmitFunction =>
		(input) => { const then = quiet(input); return async (o) => { if (o.result.type === 'success') added = `${name} is on the dashboard.`; await (await then)?.(o); }; };
</script>

<div class="add">
	<div class="kinds">
		<form method="GET" role="search"><input type="hidden" name="board" value={board} /><input type="hidden" name="edit" value="add" />
			<label class="visually-hidden" for="figure-q">Search the figures</label><input id="figure-q" name="q" type="search" maxlength="60" placeholder="Search" bind:value={typed} /><noscript><button class="btn quiet small">Search</button></noscript></form>
		<nav aria-label="Parts of the reports"><ul>
			<li><a href={link('')} aria-current={!chosen && !words.length ? 'true' : undefined} data-sveltekit-reset="false" data-sveltekit-replacestate onclick={() => (typed = '')}>All</a></li>
			{#each sections as s (s)}<li><a href={link(s)} aria-current={chosen === s ? 'true' : undefined} data-sveltekit-reset="false" data-sveltekit-replacestate onclick={() => (typed = '')}>{s}</a></li>{/each}
		</ul></nav>
	</div>
	<div>
		<p class="said" aria-live="polite">{added}</p>
		{#each shown as s (s.name)}
			<h3>{s.name}</h3>
			<ul class="list">{#each s.list as r (r.of)}<li>
				<div><strong>{r.of}</strong><p class="muted">{r.about}</p></div>
				<form method="POST" action={place.act} use:enhance={send(r.of)}><input type="hidden" name="do" value="add" />
					{#if r.ways.length > 1}<label class="visually-hidden" for="way-{r.ways[0].key}">Show {r.of}</label><select id="way-{r.ways[0].key}" name="key">{#each r.ways as x (x.key)}<option value={x.key}>{x.label}</option>{/each}</select>{:else}<input type="hidden" name="key" value={r.ways[0].key} />{/if}
					<button class="btn quiet small"><Icon name="plus" />Add<span class="visually-hidden">{' '}{r.of}</span></button></form>
			</li>{/each}</ul>
		{:else}<EmptyState inline>No figure has those words.</EmptyState>{/each}
	</div>
</div>

<style>
	.add { display: grid; grid-template-columns: 13rem minmax(0, 1fr); gap: var(--space-5); }
	.kinds { display: flex; flex-direction: column; gap: var(--space-3); }
	form { margin: 0; }
	nav ul, .list { list-style: none; margin: 0; padding: 0; }
	nav a { display: flex; align-items: center; min-height: 2rem; padding: 0 var(--space-3); border-radius: var(--radius-menu); color: var(--text); text-decoration: none; }
	nav a:hover { background: var(--hover); }
	nav a[aria-current] { background: var(--selected); color: var(--selected-text); font-weight: var(--weight-semibold); }
	.said { min-height: 1.4em; margin: 0; color: var(--ok); font-size: var(--text-sm); }
	h3 { margin: var(--space-3) 0 0; color: var(--muted); font-size: var(--text-sm); }
	.list li { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	.list div { min-width: 0; }
	.list p { margin: 0; font-size: var(--text-sm); }
	.list form { flex: none; display: flex; gap: var(--space-2); align-items: center; }
	.list select { width: 11rem; }
	@media (max-width: 50rem) {
		.add { grid-template-columns: minmax(0, 1fr); gap: var(--space-2); }
		nav ul { display: flex; gap: var(--space-1); overflow-x: auto; }
		nav li { flex: none; }
		nav a { min-height: var(--target); }
		.list li { flex-direction: column; align-items: stretch; }
		.list select { flex: 1; width: auto; }
	}
</style>
