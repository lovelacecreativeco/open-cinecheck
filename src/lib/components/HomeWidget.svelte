<!-- @component
One widget on Home: its icon, title and view to choose, and what it shows. A slow one opens empty and asks for its
contents when it comes near the screen, one at a time.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `w` | `PlacedWidget` | required | The widget as this person placed it (`homeFor` in `src/lib/server/widgets.ts`). |
| `shortcuts` | `Shortcut[]` | `[]` | This person's shortcuts, for the widget that shows them. |
| `editing` | `boolean` | `false` | Home is being arranged: a widget with nothing to say stands there all the same. |
| `quiet` | `SubmitFunction` | required | How its small form is sent without the page moving. |
| `place` | `Place` | Home's | The addresses of the page it stands on: `from` answers a widget, `all` draws every chart, `edit` opens the arranging, `act` takes a change. |
| `fixed` | `boolean` | `false` | This person can't change it: no view to choose. |

It takes no snippets.

```svelte
<HomeWidget w={data.home.widgets[0]} quiet={quiet} />
```
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$lib/enhance';
	import type { SubmitFunction } from '$app/forms';
	import type { PlacedWidget, Shortcut, Shown } from '$lib/server/widgets';
	import { inTurn } from '$lib/in-turn';
	import Icon, { iconNamed } from './Icon.svelte';
	import WidgetBody from './WidgetBody.svelte';
	import { HOME_PLACE, type Place } from '$lib/widgets';
	let { w, shortcuts = [], editing = false, quiet, place = HOME_PLACE, fixed = false }: {
		w: PlacedWidget; shortcuts?: Shortcut[]; editing?: boolean; quiet: SubmitFunction; place?: Place; fixed?: boolean
	} = $props();
	let late = $state.raw<{ of: string; body: Shown | null; failed: boolean } | null>(null);
	let near = $state(false), tries = $state(0);
	let box: HTMLElement | undefined = $state();
	const asked = $derived(`${place.from}/${w.key}/${w.choice ?? ''}/${w.size}`);
	const waits = $derived(!w.body && !w.failed);
	// The last answer stands while the next one is on its way.
	const body = $derived(w.body ?? late?.body ?? null);
	const failed = $derived(w.failed || (!!late?.failed && late.of === asked));
	/** A count at the end of a title ("Picking up today (4)") stands on its own, at the end of the line. */
	const parted = $derived(/^(.*\S) \((\d[\d,]*)\)$/.exec(w.own ?? body?.title ?? w.title));
	const title = $derived(w.own ?? body?.title ?? w.title);
	onMount(() => {
		const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { near = true; io.disconnect(); } }, { rootMargin: '300px' });
		if (box) io.observe(box);
		return () => io.disconnect();
	});
	$effect(() => {
		void tries;
		const of = asked;
		if (!near || !waits) return;
		const stop = new AbortController(), q = new URLSearchParams({ key: w.key, size: w.size, ...(w.choice ? { choice: w.choice } : {}) });
		inTurn(async () => {
			const r = await fetch(`${place.from}${place.from.includes('?') ? '&' : '?'}${q}`, { signal: stop.signal });
			if (!r.ok) throw new Error(String(r.status));
			const got = (await r.json()) as { body: Shown | null; failed: boolean };
			if (!stop.signal.aborted) late = { of, ...got };
		}, stop.signal).catch(() => { if (!stop.signal.aborted) late = { of, body: null, failed: true }; });
		return () => stop.abort();
	});
</script>

{#if w.key === 'core.heading'}
	<h2 class="across">{w.text || (editing ? 'Heading' : '')}</h2>
{:else if w.key === 'core.shortcuts' && !editing && shortcuts.length}
	<!-- Ways on, not a list to read: each is a small tray of its own. -->
	<section class="chips" id={w.at} aria-labelledby="{w.at}-h">
		<h2 id="{w.at}-h" class="visually-hidden">{title}</h2>
		<ul>{#each shortcuts as s (s.href)}<li><a class="chip area-{s.area}" href={s.href}><Icon name={iconNamed(s.icon)} />{s.label}</a></li>{/each}<li><a class="btn quiet small choose" href="/admin?edit=shortcuts" data-sveltekit-reset="false" aria-label="Choose shortcuts" title="Choose shortcuts"><Icon name="settings" /><span class="words">Choose</span></a></li></ul>
	</section>
{:else}
	<section class="card widget" id={w.at} aria-labelledby="{w.at}-h" bind:this={box} aria-busy={waits && near && !body && !failed ? true : undefined}>
		<header>
			<span class="picture area-{w.area}"><Icon name={iconNamed(w.icon)} /></span>
			<h2 id="{w.at}-h">{#if parted}{parted[1]} <span class="count"><span class="visually-hidden">(</span>{parted[2]}<span class="visually-hidden">)</span></span>{:else}{title}{/if}</h2>
			{#if w.choices.length > 1 && !editing && !fixed}
				<form method="POST" action={place.act} use:enhance={quiet}>
					<input type="hidden" name="do" value="choose" /><input type="hidden" name="id" value={w.id} />
					<select name="choice" aria-label="Show in {w.title}" value={w.choice} onchange={(e) => e.currentTarget.form?.requestSubmit()}>{#each w.choices as c (c.key)}<option value={c.key} selected={c.key === w.choice}>{c.label}</option>{/each}</select>
					<noscript><button class="btn quiet small">Show</button></noscript>
				</form>
			{/if}
		</header>
		{#if w.key === 'core.shortcuts'}
			{#if shortcuts.length}
				<ul class="shortcuts">{#each shortcuts as s (s.href)}<li><a href={s.href}><span class="picture big area-{s.area}"><Icon name={iconNamed(s.icon)} /></span>{s.label}</a></li>{/each}</ul>
			{:else}<p class="muted">No shortcuts yet. <a href="/admin?edit=shortcuts">Choose some</a>.</p>{/if}
		{:else if w.key === 'core.note'}
			{#if w.text}<WidgetBody {title} body={{ text: w.text }} />{:else}<p class="muted">An empty note.{#if !fixed}{' '}<a href="{place.edit}#w-{w.id}">Write it</a>.{/if}</p>{/if}
		{:else if failed}
			<p>This didn’t load.</p>
			<p><button type="button" class="btn quiet small" onclick={() => { late = null; near = true; tries += 1; }}>Try again</button></p>
		{:else if body}
			<WidgetBody {body} {title} />
		{:else}
			<div class="wait" aria-hidden="true"></div>
			<noscript><a class="btn quiet" href={place.all}>Show the charts</a></noscript>
		{/if}
	</section>
{/if}

<style>
	.widget { display: flex; flex-direction: column; gap: var(--space-3); flex: 1; min-width: 0; margin: 0; padding: var(--card-pad); scroll-margin-top: var(--space-6); container-type: inline-size; }
	header { display: flex; align-items: center; gap: var(--space-2); min-height: 1.75rem; }
	header h2 { flex: 1; min-width: 0; margin: 0; font-size: var(--text-page); font-weight: var(--weight-semibold); line-height: 1.3; overflow-wrap: anywhere; }
	header form { flex: none; margin: 0; }
	header select { width: auto; max-width: 9.5rem; min-height: 1.75rem; height: 1.75rem; padding-block: 0; border-color: transparent; background-color: transparent; color: var(--muted); font-size: var(--text-sm); }
	header select:is(:hover, :focus-visible) { border-color: var(--line-strong); color: var(--text); }
	.picture { flex: none; display: inline-grid; place-items: center; width: 1.75rem; height: 1.75rem; border-radius: var(--radius); background: var(--af); color: var(--a); }
	.shortcuts { list-style: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(6.5rem, 1fr)); gap: var(--space-2); margin: 0; padding: 0; }
	.shortcuts a { display: flex; flex-direction: column; align-items: center; gap: var(--space-2); min-height: var(--target); padding: var(--space-2) var(--space-1); border-radius: var(--radius-menu); color: var(--text); font-size: var(--text-sm); font-weight: var(--w-ui); line-height: 1.25; text-align: center; text-decoration: none; overflow-wrap: anywhere; }
	/* On a phone they stand three or four in a row, all of them in sight and small enough to leave room for what needs attention. */
	@media (max-width: 40rem) {
		.shortcuts { grid-template-columns: repeat(auto-fill, minmax(4.75rem, 1fr)); gap: var(--space-1); margin-inline: calc(var(--space-3) * -1); }
		.shortcuts a { padding-inline: 0; gap: var(--space-1); hyphens: auto; }
	}
	.shortcuts a:hover { background: var(--hover); }
	/* Each area has its color, so a shortcut is found by eye; its name always stands under it. */
	.big { width: 2.75rem; height: 2.75rem; border-radius: var(--radius-card); }
	.big :global(.icon) { width: 1.375rem; height: 1.375rem; }
	.count { margin-left: var(--space-1); color: var(--muted); font-weight: var(--weight-regular); font-variant-numeric: tabular-nums; }
	.chips ul { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
	.chip { display: inline-flex; align-items: center; gap: var(--space-2); min-height: var(--target); padding: 0 var(--space-3); border: 1px solid var(--card-line); border-radius: var(--radius-card); background: var(--panel); box-shadow: var(--card-shadow); color: var(--text); font-size: var(--text-sm); font-weight: var(--weight-semibold); text-decoration: none; }
	.chip :global(.icon) { color: var(--a); }
	.chip:hover { border-color: var(--line-strong); }
	.choose { min-width: var(--target); min-height: var(--target); justify-content: center; }
	.words { display: none; }
	@media (max-width: 40rem) {
		.chips ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); }
		.chip { width: 100%; }
		/* The last place in the grid, in words like the rest. */
		.choose { width: 100%; justify-content: flex-start; padding-inline: var(--space-3); border-color: var(--card-line); }
		.words { display: inline; }
	}
	.across { margin: var(--space-3) 0 0; font-size: var(--text-h2); }
	.wait { min-height: 9rem; border-radius: var(--radius); background: var(--quiet); }
	@media (scripting: none) { .wait { display: none; } }
	@media (pointer: coarse), (max-width: 63.99rem) {
		/* A finger's height, given back by a negative margin: the header stays as tall as its title. */
		header select { min-height: var(--target); height: var(--target); margin-block: calc((1.75rem - var(--target)) / 2); font-size: 1rem; }
	}
</style>
