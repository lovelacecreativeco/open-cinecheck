<!-- @component
The shared clock: a number, a PIN and one button. Whoever was just clocked in or out reads their own name large, so a
wrong number is seen at once. The answer goes after a few seconds, for the next person. It works without JavaScript.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `data` | `Record<string, unknown>` | none | What the page's load gave: the time, the day and the time zone. |
| `form` | `Record<string, unknown> \| null` | none | The answer to the last press. |

It takes no snippets.

```svelte
<Clock data={pageData} form={form} />
```
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import Notice from '$lib/components/ui/Notice.svelte';
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(data as { time: string; day: string; zone: string });
	const f = $derived(form as { ok: boolean; message: string; name?: string; note?: string; values?: { number?: string } } | null);
	let gone = $state(false);
	const shown = $derived(gone ? null : f);
	let now = $state<string | null>(null);
	let number = $state<HTMLInputElement>();
	$effect(() => {
		const tell = () => (now = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: d.zone }));
		tell();
		const t = setInterval(tell, 5000);
		return () => clearInterval(t);
	});
	$effect(() => {
		gone = false;
		if (!f?.ok) return;
		const t = setTimeout(() => {
			gone = true;
			void goto(page.url.pathname + page.url.search, { replaceState: true, noScroll: true, invalidateAll: false }).then(() => number?.focus());
		}, f.note ? 15_000 : 8000);
		return () => clearTimeout(t);
	});
</script>

<div class="card clock">
	<h1>Clock in or out</h1>
	<p class="time"><b>{now ?? d.time}</b> <span>{d.day}</span></p>
	{#if shown?.ok}
		<div class="done" role="status">
			<p class="who">{shown.name}</p>
			<p>{shown.message}</p>
			{#if shown.note}<p class="note">{shown.note}</p>{/if}
		</div>
	{:else if shown}
		<Notice tone="error" focus>{shown.message}</Notice>
	{/if}
	<form method="POST" action="?/act" autocomplete="off">
		<input type="hidden" name="_action" value="press" />
		<input type="hidden" name="_form" value="press" />
		<!-- svelte-ignore a11y_autofocus -->
		<label>Your number <input bind:this={number} name="number" inputmode="numeric" pattern="[0-9]*" maxlength="9" required autocomplete="off" autofocus={!shown || shown.ok} value={shown?.values?.number ?? ''} /></label>
		<label>Your PIN <input class="pin" name="pin" inputmode="numeric" pattern="[0-9]*" maxlength="8" required autocomplete="off" /></label>
		<button class="btn">Clock in or out</button>
	</form>
	<p class="muted">No number yet? Choose a PIN on your own Time clock page, or ask an administrator.</p>
</div>

<style>
	.clock { max-width: 28rem; display: grid; gap: var(--space-4); }
	.clock h1, .clock p { margin: 0; }
	.time { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2) var(--space-3); color: var(--muted); }
	.time b { color: var(--text); font-size: 2.5rem; line-height: 1.1; font-variant-numeric: tabular-nums; }
	form { display: grid; gap: var(--space-4); margin: 0; }
	label { display: grid; gap: var(--space-1); font-weight: var(--weight-semibold); }
	input:not([type='hidden']) { font-size: var(--text-xl); min-height: 3.5rem; letter-spacing: 0.1em; width: 100%; }
	/* Not a password box: a browser on a counter computer would offer to keep it. */
	.pin { -webkit-text-security: disc; }
	button { min-height: 3.5rem; font-size: var(--text-lg); }
	.done { padding: var(--space-4) var(--space-5); border: 2px solid var(--ok); border-radius: var(--radius-card); background: var(--ok-bg); }
	.who { font-size: 2rem; line-height: 1.2; font-weight: var(--weight-bold); overflow-wrap: anywhere; }
	.note { margin-top: var(--space-2) !important; }
</style>
