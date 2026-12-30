<script lang="ts">
	// Ends this customer’s list and screen. `done`: the big button of the last screen.
	import { inner } from '$lib/addresses';
	import FormName from '$lib/components/FormName.svelte';
	let { act, home, done = false }: { act: string; home: string; done?: boolean } = $props();
</script>

<form method="POST" action={act} class="over">
	<FormName action="over" of={done ? 'done' : 'over'} />
	<input type="hidden" name="home" value={inner(home) ?? home} />
	<button class="btn big" class:quiet={!done} class:primary={done}>{done ? 'Done' : 'Start over'}</button>
</form>

<style>
	.over { margin: 0; }
	.big { min-height: calc(var(--target) * 1.25); padding-inline: var(--space-6); font-size: var(--text-md); }
</style>
