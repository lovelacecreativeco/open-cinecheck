<!-- @component
"Add a widget": every widget this person may put on Home, by group or by words, each with what it shows, a look at it,
and a button for each size. Its groups and search are ordinary links and a form, so it works without JavaScript.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `offered` | `Offered[]` | required | What may be added. |
| `placed` | `PlacedWidget[]` | required | What is on Home already. |
| `group` | `string` | `''` | The group chosen in the address, or none. |
| `q` | `string` | `''` | The words looked for. |
| `quiet` | `SubmitFunction` | required | How its small forms are sent without the page moving. |
| `plugins` | `boolean` | `false` | This person may install plugins: say where more widgets come from. |

It takes no snippets.

```svelte
<AddWidget offered={data.home.offered} placed={data.home.widgets} {quiet} />
```
-->
<script lang="ts">
	import { enhance } from '$lib/enhance';
	import type { SubmitFunction } from '$app/forms';
	import type { WidgetGroup, WidgetSize } from '$lib/plugin-api';
	import type { PlacedWidget, Shown } from '$lib/server/widgets';
	import { GROUPS, SIZES, type Offered } from '$lib/widgets';
	import { areaOf } from '$lib/left-bar';
	import Icon, { iconNamed } from './Icon.svelte';
	import WidgetBody from './WidgetBody.svelte';
	import EmptyState from './ui/EmptyState.svelte';
	import StatusBadge from './ui/StatusBadge.svelte';
	let { offered, placed, group = '', q = '', quiet, plugins = false }: { offered: Offered[]; placed: PlacedWidget[]; group?: string; q?: string; quiet: SubmitFunction; plugins?: boolean } = $props();
	let typed = $derived(q);
	const words = $derived(typed.toLowerCase().split(/\s+/).filter(Boolean));
	const groups = $derived((Object.keys(GROUPS) as WidgetGroup[]).map((g) => ({ key: g, label: GROUPS[g], count: offered.filter((o) => o.group === g).length })).filter((g) => g.count));
	const chosen = $derived(words.length ? '' : groups.some((g) => g.key === group) ? group : '');
	const shown = $derived(
		groups.map((g) =>
			({
				...g,
				list: offered.filter((o) => o.group === g.key && (!chosen || chosen === g.key) && words.every((w) => `${o.title} ${o.about} ${g.label}`.toLowerCase().includes(w)))
			})).filter((g) => g.list.length)
	);
	const found = $derived(shown.reduce((n, g) => n + g.list.length, 0));
	const on = (o: Offered) => (o.words ? undefined : placed.find((w) => w.key === o.key));
	let looks = $state<Record<string, { body: Shown | null; failed: boolean }>>({});
	async function look(o: Offered) {
		if (looks[o.key]) return;
		try {
			const r = await fetch(`/admin/widget?${new URLSearchParams({ key: o.key, size: o.sizes[0] })}`);
			if (!r.ok) throw new Error();
			looks[o.key] = await r.json();
		} catch { looks[o.key] = { body: null, failed: true }; }
	}
</script>

<div class="add">
	<div class="kinds">
		<form method="GET" action="/admin" role="search">
			<input type="hidden" name="edit" value="add" />
			<label class="visually-hidden" for="widget-q">Search the widgets</label>
			<input id="widget-q" name="q" type="search" maxlength="60" placeholder="Search" bind:value={typed} />
			<noscript><button class="btn quiet small">Search</button></noscript>
		</form>
		<nav aria-label="Kinds of widgets">
			<ul>
				<li><a href="/admin?edit=add" aria-current={!chosen && !words.length ? 'true' : undefined} data-sveltekit-reset="false" data-sveltekit-replacestate onclick={() => (typed = '')}>All<span class="count">{offered.length}</span></a></li>
				{#each groups as g (g.key)}<li><a href="/admin?edit=add&group={g.key}" aria-current={chosen === g.key ? 'true' : undefined} data-sveltekit-reset="false" data-sveltekit-replacestate onclick={() => (typed = '')}>{g.label}<span class="count">{g.count}</span></a></li>{/each}
			</ul>
		</nav>
	</div>
	<div class="choices">
		<p class="visually-hidden" aria-live="polite">{found} {found === 1 ? 'widget' : 'widgets'}</p>
		{#each shown as g (g.key)}
			<h3>{g.label}</h3>
			<ul class="list">
				{#each g.list as o (o.key)}
					{@const at = on(o)}
					<li>
						<span class="picture area-{areaOf(o.group)}"><Icon name={iconNamed(o.icon)} /></span>
						<div class="about">
							<p class="name"><strong>{o.title}</strong>{#if at}{' '}<StatusBadge tone="ok">On Home</StatusBadge>{/if}</p>
							<p class="muted">{o.about}</p>
							{#if !o.words && o.key !== 'core.shortcuts'}
								<details ontoggle={(e) => { if (e.currentTarget.open) void look(o); }}>
									<summary>Look at it<span class="visually-hidden">: {o.title}</span></summary>
									<div class="look" aria-busy={!looks[o.key] || undefined}>{#if looks[o.key]?.body}<p class="look-title">{looks[o.key].body!.title ?? o.title}</p><WidgetBody preview title={o.title} body={looks[o.key].body!} />{:else if looks[o.key]}<p>It can’t be shown just now.</p>{:else}<p class="muted">One moment…</p>{/if}</div>
								</details>
							{/if}
						</div>
						<div class="put">
							<form method="POST" action="?/arrange" use:enhance={quiet}>
								<input type="hidden" name="do" value={at ? 'size' : 'add'} /><input type="hidden" name="key" value={o.key} /><input type="hidden" name="id" value={at?.id ?? ''} /><input type="hidden" name="back" value="add" /><input type="hidden" name="group" value={chosen} />
								{#if at || o.sizes.length > 1}
									<fieldset aria-label="{at ? 'Width' : 'Add it as'}: {o.title}"><legend>{at ? 'Width' : 'Add it as'}</legend>{#each (Object.keys(SIZES) as WidgetSize[]).filter((x) => o.sizes.includes(x)) as x (x)}<button class="btn quiet small" name="size" value={x} aria-pressed={at ? at.size === x : undefined}>{SIZES[x].label}</button>{/each}</fieldset>
								{:else}<button class="btn quiet small" name="size" value={o.sizes[0]}><Icon name="plus" />Add<span class="visually-hidden">{' '}{o.title}</span></button>{/if}
							</form>
							{#if at}<form method="POST" action="?/arrange" use:enhance={quiet}><input type="hidden" name="do" value="remove" /><input type="hidden" name="id" value={at.id} /><input type="hidden" name="back" value="add" /><input type="hidden" name="group" value={chosen} /><button class="btn quiet small">Remove<span class="visually-hidden">{' '}{o.title}</span></button></form>{/if}
						</div>
					</li>
				{/each}
			</ul>
		{:else}<EmptyState inline>No widget has those words.</EmptyState>{/each}
		{#if plugins}<p class="muted">Plugins bring widgets of their own. <a href="/admin/settings/plugins">See the plugins</a>.</p>{/if}
	</div>
</div>

<style>
	.add { display: grid; grid-template-columns: 13rem minmax(0, 1fr); gap: var(--space-5); min-height: 0; }
	.kinds { display: flex; flex-direction: column; gap: var(--space-3); }
	.kinds form { margin: 0; }
	nav ul, .list { list-style: none; margin: 0; padding: 0; }
	nav a { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); min-height: 2rem; padding: 0 var(--space-3); border-radius: var(--radius-menu); color: var(--text); text-decoration: none; }
	nav a:hover { background: var(--hover); }
	nav a[aria-current] { background: var(--selected); color: var(--selected-text); font-weight: var(--weight-semibold); }
	nav a[aria-current] .count { color: inherit; }
	.count { color: var(--muted); font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
	h3 { margin: var(--space-4) 0 0; font-size: var(--text-sm); color: var(--muted); }
	h3:first-of-type { margin-top: 0; }
	.list li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: var(--space-3); padding: var(--space-3) 0; border-bottom: 1px solid var(--line); }
	.picture { display: inline-grid; place-items: center; width: 2rem; height: 2rem; border-radius: var(--radius); background: var(--af); color: var(--a); }
	.about p { margin: 0; }
	.about details { margin-top: var(--space-1); }
	.about summary { width: fit-content; color: var(--accent-ink); font-size: var(--text-sm); cursor: pointer; }
	.look { margin-top: var(--space-2); padding: var(--space-3) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--canvas); }
	.look-title { font-weight: var(--weight-semibold); margin-bottom: var(--space-2) !important; }
	.put { display: flex; flex-direction: column; align-items: flex-end; gap: var(--space-2); }
	.put form { margin: 0; }
	.put fieldset { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--space-1); margin: 0; padding: 0; border: 0; }
	.put legend { float: left; margin-right: var(--space-2); padding: 0; color: var(--muted); font-size: var(--text-sm); font-weight: var(--weight-regular); line-height: 1.75rem; }
	.put button[aria-pressed='true'] { background: var(--selected); color: var(--selected-text); }
	@media (scripting: none) { .about details { display: none; } }
	@media (max-width: 50rem) {
		.add { grid-template-columns: minmax(0, 1fr); gap: var(--space-3); }
		nav ul { display: flex; gap: var(--space-1); overflow-x: auto; padding-bottom: var(--space-1); }
		nav li { flex: none; }
		nav a { min-height: var(--target); }
		.list li { grid-template-columns: auto minmax(0, 1fr); }
		.put { grid-column: 2; align-items: flex-start; }
		.put fieldset { justify-content: flex-start; }
	}
</style>
