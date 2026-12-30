<!-- @component
The letter keys a page answers to, listed behind a small fold, with a switch for people whose keyboard or voice program
types letters by itself. Kept on this device. Nothing here is the only way to do a thing.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `keys` | `Array<{ key: string; label: string; go: () => void }>` | none | A letter, what it does, and doing it. |

```svelte
<Keys keys={[{ key: 'c', label: 'Write an email', go: () => goto('/write') }]} />
```
-->
<script lang="ts">
	import { onMount } from 'svelte';
	let { keys }: { keys: Array<{ key: string; label: string; go: () => void }> } = $props();
	let on = $state(false), here = $state(false);
	onMount(() => { here = true; try { on = localStorage.getItem('mail-keys') !== 'off'; } catch { on = true; } });
	function press(e: KeyboardEvent) {
		const t = e.target as HTMLElement | null;
		if (!on || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || t?.closest('input:not([type="checkbox"]), textarea, select, [contenteditable], dialog, [role="listbox"]')) return;
		const k = keys.find((x) => x.key === e.key);
		if (k) { e.preventDefault(); k.go(); }
	}
	function turn(v: boolean) { on = v; try { localStorage.setItem('mail-keys', v ? 'on' : 'off'); } catch { /* This visit only, then. */ } }
</script>

<svelte:window onkeydown={press} />
{#if here}<details class="keys"><summary>Keys</summary>
	<label class="check"><input type="checkbox" checked={on} onchange={(e) => turn(e.currentTarget.checked)} /> Use these keys on this device</label>
	<dl>{#each keys as k (k.key)}<div><dt><kbd>{k.key}</kbd></dt><dd>{k.label}</dd></div>{/each}</dl></details>{/if}

<style>
	.keys { margin-top: var(--space-5); font-size: var(--text-sm); color: var(--muted); }
	dl { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-5); margin: var(--space-2) 0 0; }
	dl div { display: flex; gap: var(--space-2); align-items: center; }
	dd { margin: 0; }
	kbd { display: inline-grid; place-items: center; min-width: 1.5rem; padding: 0 var(--space-1); border: 1px solid var(--line-strong); border-radius: var(--radius-xs); background: var(--panel); color: var(--text); font: inherit; }
</style>
