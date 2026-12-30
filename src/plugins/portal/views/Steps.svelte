<script lang="ts">
	// What is still to do before somebody can book, and what was looked at.
	import Card from '$lib/components/ui/Card.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import type { PortalHome } from '../index.ts';
	let { list }: { list: PortalHome['steps'] } = $props();
	const need = $derived(list.filter((x) => !x.done && !x.for)), some = $derived(list.filter((x) => x.for)), done = $derived(list.filter((x) => x.done && !x.for));
</script>

{#if need.length || some.length || done.length}
	<div class="before-booking"><Card title={need.length ? 'Before you book' : 'Can I book?'} headingId="steps-h">
		{#if need.length}
			<ul class="needs">{#each need as x (x.label)}<li><StatusBadge tone="warn">To do</StatusBadge><div><strong>{x.label}</strong>{#if x.text}<p class="muted">{x.text}</p>{/if}</div></li>{/each}</ul>
		{:else}<p>Yes. Nothing on your account stands in the way.</p>{/if}
		{#if done.length || some.length}
			<details class="rest"><summary>What we looked at</summary>
				<ul class="needs">
					{#each done as x (x.label)}<li><StatusBadge tone="ok">Done</StatusBadge><div>{x.label}</div></li>{/each}
					{#each some as x (x.label)}<li><StatusBadge tone={x.done ? 'ok' : 'info'}>{x.done ? 'Done' : 'Only some gear'}</StatusBadge><div>{x.label}<p class="muted">{x.for}{x.text ? `. ${x.text}` : ''}</p></div></li>{/each}
				</ul>
			</details>
		{/if}
	</Card></div>
{/if}
