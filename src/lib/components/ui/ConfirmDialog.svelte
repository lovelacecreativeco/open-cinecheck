<!-- @component
The one way to ask before something that can't be undone. It is the browser's own `<dialog>`: the focus stays in
it and Escape closes it.

- With `trigger` it draws the button that opens it. Without JavaScript that button posts the form at once, so
  the action still works.
- With `bind:open` and no trigger, the page opens it.
- With `form` the dialog has no form of its own. Its button sends that form on the page, so what was typed there
  goes with it.
- With `onconfirm` nothing is posted: the button calls it and closes the dialog. It draws no form then, so it
  can sit inside another one.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `action` | `string` | `''` | Where the form posts. |
| `onconfirm` | `() => void` | none | Called when it is confirmed, in place of a post. |
| `title` | `string` | required | The question. |
| `trigger` | `string` | none | The words on the button that opens it. |
| `triggerLabel` | `string` | none | That button's name for screen readers, when its word is short ("Remove: Sam Rivera, Tue 9:00 am"). |
| `open` (can be bound) | `boolean` | `false` | Bind it to open the dialog from the page. |
| `confirm` | `string` | `'Confirm'` | The word on the button that does it. |
| `cancel` | `string` | `'Cancel'` | The word on the button that doesn't. |
| `danger` | `boolean` | `true` | Draw the button in red. |
| `small` | `boolean` | `false` | A small trigger. |
| `quiet` | `boolean` | `false` | An outlined trigger, for an action that isn't the row's main one. |
| `enhance` | `boolean` | `false` | Send the form without loading the whole page. |
| `children` | `Snippet` | none | What will happen, in a sentence. |
| `fields` | `Snippet` | none | The hidden inputs the action needs. |
| `form` | `string` | none | The id of a form on the page to send. |
| `name` | `string` | none | With `form`: the name sent with it. |
| `value` | `string` | none | With `form`: the value sent with it. |

Snippets: `children`, `fields`.

```svelte
<ConfirmDialog action="?/remove" title="Remove this location?" trigger="Remove">
  <p>Its items stay, without a location.</p>
  {#snippet fields()}<input type="hidden" name="id" value={l.id} />{/snippet}
</ConfirmDialog>
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { enhance as kitEnhance } from '$app/forms';

	type Props = {
		action?: string;
		onconfirm?: () => void;
		title: string;
		trigger?: string;
		/** The trigger's accessible name when its visible word is short ("Remove" in a row: "Remove: Sam Rivera, Tue 9:00 am"). */
		triggerLabel?: string;
		open?: boolean;
		confirm?: string;
		cancel?: string;
		danger?: boolean;
		small?: boolean;
		/** An outlined trigger, for an action that is not the row's main one. */
		quiet?: boolean;
		enhance?: boolean;
		children?: Snippet;
		fields?: Snippet;
		form?: string;
		name?: string;
		value?: string;
	};
	let {
		action = '', onconfirm, title, trigger, triggerLabel, open = $bindable(false), confirm = 'Confirm', cancel = 'Cancel', danger = true,
		small = false, quiet = false, enhance = false, children, fields, form, name, value
	}: Props = $props();
	let dialog = $state<HTMLDialogElement | null>(null);
	let enhanced = $state(false);
	const hid = $props.id();
	$effect(() => void (enhanced = true));
	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) dialog.showModal();
		else if (!open && dialog.open) dialog.close();
	});
	function submitAction(node: HTMLFormElement) {
		if (!enhance) return;
		return kitEnhance(node, () => async ({ update }) => {
			open = false;
			await update();
			// The row that held the trigger may be gone now: don't leave keyboard focus on nothing.
			if (!document.activeElement || document.activeElement === document.body) document.getElementById('main')?.focus();
		});
	}
</script>

{#if enhanced || !trigger}
	{#if trigger}<button type="button" class="btn" class:small class:danger class:quiet aria-label={triggerLabel} onclick={() => (open = true)}>{trigger}</button>{/if}
	<dialog bind:this={dialog} class="ui-confirm" aria-labelledby="{hid}-h" aria-describedby={children ? `${hid}-d` : undefined} onclose={() => (open = false)}>
		{#if onconfirm}
			<div class="ui-confirm-in">
				<h2 id="{hid}-h">{title}</h2>
				{#if children}<div class="ui-confirm-body" id="{hid}-d">{@render children()}</div>{/if}
				<div class="ui-confirm-actions">
					<button type="button" class="btn quiet" onclick={() => (open = false)}>{cancel}</button>
					<button type="button" class="btn" class:primary={!danger} class:danger onclick={() => { open = false; onconfirm(); }}>{confirm}</button>
				</div>
			</div>
		{:else if form}
			<div class="ui-confirm-in">
				<h2 id="{hid}-h">{title}</h2>
				{#if children}<div class="ui-confirm-body" id="{hid}-d">{@render children()}</div>{/if}
				<div class="ui-confirm-actions">
					<button type="button" class="btn quiet" onclick={() => (open = false)}>{cancel}</button>
					<button type="submit" {form} formaction={action} {name} {value} class="btn" class:primary={!danger} class:danger>{confirm}</button>
				</div>
			</div>
		{:else}
			<form method="POST" {action} use:submitAction>
				<h2 id="{hid}-h">{title}</h2>
				{#if children}<div class="ui-confirm-body" id="{hid}-d">{@render children()}</div>{/if}
				{@render fields?.()}
				<div class="ui-confirm-actions">
					<button type="button" class="btn quiet" onclick={() => (open = false)}>{cancel}</button>
					<button type="submit" class="btn" class:primary={!danger} class:danger>{confirm}</button>
				</div>
			</form>
		{/if}
	</dialog>
{:else}
	<!-- Without JavaScript the question still comes first: the trigger opens a fold with the question and the
	     button that acts (a plain submit would act with nothing asked). -->
	<details class="ui-confirm-fold">
		<summary class="btn" class:small class:danger class:quiet aria-label={triggerLabel}>{trigger}</summary>
		<div class="ui-confirm-fold-in">
			<p class="ui-confirm-q"><strong>{title}</strong></p>
			{#if children}<div class="ui-confirm-body">{@render children()}</div>{/if}
			{#if form}
				<button type="submit" {form} formaction={action} {name} {value} class="btn" class:small class:danger>{confirm}</button>
			{:else}
				<form method="POST" {action}>
					{@render fields?.()}
					<button type="submit" class="btn" class:small class:danger>{confirm}</button>
				</form>
			{/if}
		</div>
	</details>
{/if}

<style>
	.ui-confirm {
		max-width: min(30rem, calc(100vw - 2rem));
		padding: var(--space-6);
		border: 1px solid var(--line);
		border-radius: var(--radius-card);
		background: var(--ink-1);
		color: var(--text);
	}
	.ui-confirm::backdrop {
		background: var(--backdrop);
	}
	.ui-confirm h2 {
		margin: 0 0 var(--space-2);
		font-size: var(--text-lg);
	}
	.ui-confirm-body :global(p) {
		margin: 0 0 var(--space-2);
	}
	.ui-confirm-actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-2);
		margin-top: var(--space-5);
	}
	.ui-confirm-fold {
		display: inline-block;
		vertical-align: top;
	}
	.ui-confirm-fold > summary {
		list-style: none;
	}
	.ui-confirm-fold > summary::-webkit-details-marker {
		display: none;
	}
	.ui-confirm-fold-in {
		margin-top: var(--space-2);
		padding: var(--space-3);
		border: 1px solid var(--line);
		border-radius: var(--radius-card);
		background: var(--ink-1);
	}
	.ui-confirm-q {
		margin: 0 0 var(--space-2);
	}
</style>
