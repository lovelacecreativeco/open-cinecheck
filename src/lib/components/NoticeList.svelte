<!-- @component
What several parts of the app want said about one record (a signature still to come, an unpaid invoice), on one tray: a
row each, with what to do about it at the right. Plugins' notices on a booking and on a person's page are drawn here,
whichever plugin they come from, so ten plugins with something to say are one list and not ten boxes.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `notices` | `Array<PluginNotice & { icon?: string; area?: AreaKey }>` | none | What is said, in the order it is shown. |
| `title` | `string` | none | The tray's heading, shown when there is more than one. |
| `headingId` | `string` | `'notices-h'` | The heading's id. |
| `act` | `boolean` | `true` | Whether what to do about it is offered. |
| `narrow` | `boolean` | `false` | In a side column: what to do stands under the words, as a link. |

It takes no snippets.

```svelte
<NoticeList title="Before anything else goes out" notices={data.notices} />
```
-->
<script lang="ts">
	import type { PluginNotice } from '$lib/plugin-api';
	import type { AreaKey } from '$lib/left-bar';
	import Icon, { iconNamed } from './Icon.svelte';
	let { notices, title, headingId = 'notices-h', act = true, narrow = false }: {
		notices: Array<PluginNotice & { icon?: string; area?: AreaKey }>; title?: string; headingId?: string; act?: boolean; narrow?: boolean;
	} = $props();
	const hot = (n: PluginNotice) => n.tone === 'warn' || n.tone === 'error';
	const named = $derived(!!title && notices.length > 1);
</script>

{#if notices.length}
	<section class="card notices" class:narrow aria-labelledby={named ? headingId : undefined} aria-label={named ? undefined : notices[0].title}>
		{#if named}<h2 id={headingId}>{title}</h2>{/if}
		<ul>
			{#each notices as n, i (n.title + i)}
				<li class="plugin-notice {n.tone}">
					<span class={['tile-icon', hot(n) ? n.tone : n.area && `area-${n.area}`]}><Icon name={hot(n) && !n.icon ? 'alert' : iconNamed(n.icon, 'info')} /></span>
					<div class="words"><p><strong>{n.title}</strong></p>{#if n.text}<p class="muted">{n.text}</p>{/if}{#if n.action && act && narrow}<p><a href={n.action.href}>{n.action.label}</a></p>{/if}</div>
					{#if n.action && act && !narrow}<a class="btn" class:quiet={i > 0 || !hot(n)} href={n.action.href}>{n.action.label}</a>{/if}
				</li>
			{/each}
		</ul>
	</section>
{/if}

<style>
	h2 { font-size: var(--text-h3); }
	ul { list-style: none; margin: 0; padding: 0; }
	li { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--space-2) var(--space-3); padding: var(--space-3) 0; }
	li + li { border-top: 1px solid var(--line); }
	li:first-child { padding-top: 0; }
	li:last-child { padding-bottom: 0; }
	.words { flex: 1 1 14rem; min-width: 0; padding-top: calc((1.75rem - var(--text-line)) / 2); overflow-wrap: anywhere; }
	.words p { margin: 0; }
	@media (max-width: 30rem) { li:has(.btn) > .btn { width: 100%; } .words { flex-basis: calc(100% - 3rem); } }
</style>
