<!--
@component
Setting up an authenticator app: the QR, the key to type, and the box for the code that proves it was read. It stands in a form.

| Prop | Type | Default | What it is |
|---|---|---|---|
| `offer` | `{ qr, key, held }` | required | From `offerApp` |
| `error` | `string \| null` | `null` | What is wrong with the code |
| `id` | `string` | `'app-code'` | The box’s id |

Example:

```svelte
<form method="POST" action="?/app"><AppOffer offer={data.offer} /><button class="btn">Turn it on</button></form>
```
-->
<script lang="ts">
	import Field from '$lib/components/ui/Field.svelte';
	let { offer, error = null, id = 'app-code' }: { offer: { qr: { path: string; n: number }; key: string; held: string }; error?: string | null; id?: string } = $props();
</script>

<ol class="how">
	<li>Open an authenticator app on your phone. Any will do, and most password managers have one.</li>
	<li>Choose to add an account, and point it at this square:
		<svg class="qr" viewBox="-2 -2 {offer.qr.n + 4} {offer.qr.n + 4}" role="img" aria-label="QR code for your authenticator app" shape-rendering="crispEdges"><rect x="-2" y="-2" width={offer.qr.n + 4} height={offer.qr.n + 4} fill="#fff" /><path d={offer.qr.path} fill="#000" /></svg>
		<details><summary>No camera? Type this key instead</summary><p><code class="key">{offer.key}</code></p></details></li>
	<li>Type the six numbers it shows now.</li>
</ol>
<input type="hidden" name="held" value={offer.held} />
<Field {id} label="Code from the app" {error}>
	{#snippet control(a)}<input type="text" name="code" {...a} inputmode="numeric" autocomplete="one-time-code" maxlength="10" required />{/snippet}
</Field>

<style>
	.how { margin: 0 0 var(--space-3); padding-left: var(--space-5); display: grid; gap: var(--space-3); }
	.qr { display: block; width: 12rem; max-width: 100%; height: auto; margin: var(--space-2) 0; border: 1px solid var(--line); border-radius: var(--radius); }
	summary { min-height: var(--control-h); display: flex; align-items: center; cursor: pointer; }
	.key { font-size: var(--text-lg); overflow-wrap: anywhere; }
</style>
