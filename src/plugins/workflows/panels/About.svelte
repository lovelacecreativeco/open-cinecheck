<script lang="ts">
	// Its name, what it is for, who hears when a run fails, and archiving it.
	import { enhance } from '$app/forms';
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	import { js } from '$lib/js-on.svelte';
	import { addresses } from '../editor-page.ts';
	import type { SubmitFunction } from '@sveltejs/kit';
	import type { EditorView } from '../editor-page.ts';
	let { d, here, saving, save }: { d: EditorView; here: Record<string, string>; saving: SubmitFunction; save: (e: Event) => void } = $props();
	const { post } = $derived(addresses(d.id));
</script>

<h2>About this workflow</h2>
<form method="POST" action={post('describe', here)} use:enhance={saving} onchange={save}>
	<div class="field"><label for="w-name">Its name</label><input type="text" id="w-name" name="name" value={d.name} maxlength="100" required /></div>
	<div class="field"><label for="w-about">What it is for</label><textarea id="w-about" name="about" rows="3" maxlength="500" value={d.about}></textarea></div>
	<div class="field"><label for="w-tell">When a run fails, tell whoever published it</label><select id="w-tell" name="tell"><option value="both" selected={d.tell === 'both'}>Under the bell and by email</option><option value="bell" selected={d.tell === 'bell'}>Under the bell</option><option value="email" selected={d.tell === 'email'}>By email</option><option value="none" selected={d.tell === 'none'}>Not at all</option></select><p class="hint">At most once a day for each workflow.{#if !d.mail} Email isn’t set up here yet.{/if}</p></div>
	{#if !js.on}<button class="btn">Save</button>{/if}
</form>
{#if d.may && d.status !== 'archived'}<ConfirmDialog action={post('archive')} title="Archive this workflow?" trigger="Archive it" confirm="Archive it" small quiet><p>It is turned off and leaves the list. Runs that are waiting are stopped. You can bring it back.</p></ConfirmDialog>{/if}

<style>
	:global(.beside) h2 { font-size: var(--text-md); margin-bottom: var(--space-2); }
	:global(.beside) h2 { scroll-margin-top: 5.5rem; }
	:global(.beside) h2:focus { outline: none; }
</style>
