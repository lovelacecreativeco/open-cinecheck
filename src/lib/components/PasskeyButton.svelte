<!--
@component
Asks the device for a passkey and posts the form it stands in with the answer. Drawn only where that can work.

| Prop | Type | Default | What it is |
|---|---|---|---|
| `what` | `'in' \| 'add'` | required | Sign in with one, or make a new one |
| `label` | `string` | required | The words on the button |
| `main` | `boolean` | `false` | The main button of its page |
| `without` | `string` | none | Said where the browser can’t |

Example:

```svelte
<form method="POST" action="?/passkey"><PasskeyButton what="in" label="Sign in with a passkey" /></form>
```
-->
<script lang="ts">
	import { js } from '$lib/js-on.svelte';
	import { canPasskey, passkeyWords, usePasskey } from '$lib/passkey';
	let { what, label, main = false, without = '' }: { what: 'in' | 'add'; label: string; main?: boolean; without?: string } = $props();
	let held = $state<HTMLInputElement>(), waiting = $state(false), problem = $state('');
	const works = $derived(js.on && canPasskey());
	async function go() {
		const form = held!.form!;
		if (!form.reportValidity()) return;
		waiting = true;
		problem = '';
		try {
			held!.value = await usePasskey(what);
			form.requestSubmit();
		} catch (e) {
			problem = passkeyWords(e, what);
		} finally {
			waiting = false;
		}
	}
</script>

{#if works}
	<input type="hidden" name="answer" bind:this={held} />
	<button type="button" class="btn" class:quiet={!main} onclick={go} disabled={waiting}>{waiting ? 'Waiting for your device…' : label}</button>
	<p class="hint problem" aria-live="polite">{problem}</p>
{:else if without}<p class="hint">{without}</p>{/if}

<style>
	.problem { margin: var(--space-1) 0 0; color: var(--danger); }
	.problem:empty { display: none; }
</style>
