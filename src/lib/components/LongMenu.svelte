<!-- @component
A menu that may be long (`menu.ts`). Past 40 choices it is one box: type in its top line and the choices open under it,
narrowed as you type; the only match is picked. What is chosen already stays in the list. It is a plain menu when short, and a whole one without
JavaScript.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `id` | `string` | required | The menu's id. |
| `name` | `string` | required | Its name in the form. |
| `groups` | `MenuGroup[]` | required | The choices, in groups. A group without a label stands on its own. |
| `value` | `string \| number \| boolean \| null` | `''` | What is chosen. |
| `empty` | `string` | none | The first line, for nothing chosen ("Choose…"). Left out, the first choice stands. |
| `what` | `string` | required | What is chosen here, for the box's own name ("Find in gear"). |
| `search` | `boolean` | `false` | Show the box however few the choices. |
| `min` | `number` | `0` | With `search`: list nothing until this many letters are typed. |
| `required` | `boolean` | none | The form can't be sent without a choice. |
| `disabled` | `boolean` | none | It can't be changed. |
| `attrs` | `Record<string, unknown>` | `{}` | More attributes for the menu, such as those a `Field` hands out. |

It takes no snippets.

```svelte
<LongMenu id="model" name="model" groups={[{ options: [{ value: 1, label: 'Tripod' }] }]} what="models" empty="Choose…" />
```
-->
<script lang="ts">
	import { js } from '$lib/js-on.svelte';
	import { tick } from 'svelte';
	import { countOf, findIn, holds, LONG_MENU, shownIn, type MenuGroup } from '$lib/menu';
	interface Props {
		id: string;
		name: string;
		groups: MenuGroup[];
		value?: string | number | boolean | null;
		/** The first line, for nothing chosen ("Choose…"); left out, the first choice stands. */
		empty?: string;
		/** What is chosen here, for the box's own name ("Find in Gear"). */
		what: string;
		/** A box however few the choices; with `min`, nothing is listed until that many letters are typed. */
		search?: boolean;
		min?: number;
		required?: boolean;
		disabled?: boolean;
		attrs?: Record<string, unknown>;
	}
	let { id, name, groups, value = '', empty, what, search = false, min = 0, required, disabled, attrs = {} }: Props = $props();
	const find = $derived(!disabled && (search || countOf(groups) > LONG_MENU));
	let picked = $derived.by(() => {
		const v = String(value ?? '');
		return holds(groups, v) ? v : empty !== undefined ? '' : String(groups[0]?.options[0]?.value ?? '');
	});
	let typed = $state('');
	const shown = $derived(find && js.on ? shownIn(groups, typed, picked, min) : groups);
	const found = $derived(typed.trim().length >= Math.max(1, min) ? countOf(findIn(groups, typed, min)) : null);
	let el: HTMLSelectElement | undefined = $state();
	/** The choices lie open under the box while somebody types there or walks through them. */
	let open = $state(false);
	async function narrowed() {
		const m = findIn(groups, typed, min);
		if (!typed.trim() || countOf(m) !== 1 || picked === String(m[0].options[0].value)) return;
		picked = String(m[0].options[0].value);
		// A page that listens to its menus (a price, a follow-up field) hears this choice like any other.
		await tick();
		el?.dispatchEvent(new Event('change', { bubbles: true }));
	}
</script>

{#snippet menu()}
	<select {id} {name} {required} {disabled} {...attrs} bind:this={el} bind:value={picked} size={find && open ? 7 : undefined} onclick={() => (open = false)}>
		{#if empty !== undefined && !holds(groups, '')}<option value="">{empty}</option>{/if}
		{#each shown as g, i (g.label ?? i)}
			{#if g.label}<optgroup label={g.label}>{#each g.options as o, k (`${o.value}:${k}`)}<option value={String(o.value)}>{o.label}</option>{/each}</optgroup>
			{:else}{#each g.options as o, k (`${o.value}:${k}`)}<option value={String(o.value)}>{o.label}</option>{/each}{/if}
		{/each}
	</select>
{/snippet}
{#if find}
	<div class="long" class:open onfocusout={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) open = false; }} role="presentation">
		<input class="find" type="search" aria-label="Find in {what}" aria-controls={id} placeholder={min ? `Type ${min} letters of a name` : 'Type to find'} autocomplete="off" bind:value={typed} onfocus={() => (open = true)} oninput={() => { open = true; void narrowed(); }} onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); open = false; } else if (e.key === 'Escape' && open) { e.stopPropagation(); open = false; } else if (e.key === 'ArrowDown' && open) { e.preventDefault(); el?.focus(); } }} />
		{@render menu()}
	</div>
{:else}{@render menu()}{/if}
{#if find}<p class="hint say" role="status">{found === null ? '' : found === 0 ? `Nothing matches “${typed.trim()}”.` : found === 1 ? 'One match: chosen.' : `${found} match.`}</p>{/if}

<style>
	/* One box: the line to type in, and under it what is chosen, or the choices while they are open. */
	:global(html.js) .long { position: relative; width: 100%; max-width: 42rem; border: 1px solid var(--line-strong); border-radius: var(--radius); background: var(--panel); }
	:global(html.js) .long :is(input, select) { width: 100%; max-width: none; border: 0; border-radius: 0; background-color: transparent; }
	:global(html.js) .long input { border-bottom: 1px solid var(--line); }
	:global(html.js) .long.open { margin-bottom: var(--control-h); }
	:global(html.js) .long.open select { position: absolute; z-index: 30; top: 100%; left: -1px; width: calc(100% + 2px); height: auto; padding: var(--space-1); border: 1px solid var(--line-strong); border-radius: 0 0 var(--radius) var(--radius); background-color: var(--panel); background-image: none; box-shadow: var(--shadow-2); overflow-y: auto; }
	.say { margin: var(--space-1) 0 0; }
	.say:empty { display: none; }
	/* Without JavaScript the menu is whole and the box would do nothing. */
	:global(html:not(.js)) .find { display: none; }
</style>
