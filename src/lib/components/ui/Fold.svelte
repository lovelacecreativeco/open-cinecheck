<!-- @component
A section that folds to one line: a `<details>` that looks like a card, with the heading and a short note on it
("3 sent"), so a full page reads as a list of headings. It works without JavaScript, and a link to its id or its
heading's id opens it.

`open` only opens: a fold somebody opened is never shut by the page. Open it when it holds an error, the answer
to a post, or something typed. Don't use `bind:open`: a click before the page's script has loaded would be
undone.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `id` | `string` | none | The fold's id. |
| `title` | `string` | required | The heading. |
| `headingId` | `string` | none | The heading's id. |
| `note` | `string` | none | A few words on the right: a count, or what it needs. |
| `noteTone` | `'ok' \| 'warn' \| 'danger' \| 'info'` | none | Draw the note as a badge of this tone, so a fold that differs stands out. |
| `open` | `boolean` | `false` | Open it. |
| `force` | `boolean` | `false` | The same as `open`: opens it whenever this turns true. |
| `remember` | `boolean` | `false` | With an `id`: keep what somebody last did with it on that device, unless the page opens it. |
| `badge` | `Snippet` | none | A badge in place of `note`. |
| `tone` | `'plain' \| 'quiet' \| 'danger'` | `'plain'` | `quiet` for a section that matters less, `danger` for one that takes something away. |
| `level` | `2 \| 3 \| 4` | `2` | The heading's level. |
| `variant` | `'summary' \| 'show'` | `'summary'` | `summary` makes the heading the thing to press. `show` keeps the heading outside, with a "Show" and "Hide" control under it, for pages that borrowers see: some screen readers don't read a heading inside a summary as one. |
| `class` | `string` | `''` | Extra classes on the outside. |
| `children` | `Snippet` | required | What is in the fold. |

Snippets: `badge`, `children`.

```svelte
<Fold title="Past repairs" note="3" open={!!form?.errors}><p>…</p></Fold>
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { onMount, untrack } from 'svelte';
	import StatusBadge from './StatusBadge.svelte';
	let {
		id,
		title,
		headingId,
		note,
		noteTone,
		open = false,
		force = false,
		remember = false,
		badge,
		tone = 'plain',
		level = 2,
		variant = 'summary',
		class: extra = '',
		children
	}: {
		id?: string;
		title: string;
		headingId?: string;
		/** A few words on the right of the summary: a count, or what it needs. */
		note?: string;
		noteTone?: 'ok' | 'warn' | 'danger' | 'info';
		open?: boolean;
		force?: boolean;
		remember?: boolean;
		badge?: Snippet;
		tone?: 'plain' | 'quiet' | 'danger';
		level?: 2 | 3 | 4;
		/** `summary` (the heading is the summary: staff pages) or `show` (heading outside, a Show/Hide control: student pages). */
		variant?: 'summary' | 'show';
		class?: string;
		children: Snippet;
	} = $props();
	const uid = $props.id();
	const hid = $derived(headingId ?? `fold-${uid}`);
	let box: HTMLDetailsElement | undefined = $state();
	// What a link can name: the fold itself (the `details`, or the section round it in the `show` variant).
	let root: HTMLElement | undefined = $state();
	// `open` only ever opens: once it has been true the attribute stays, so a later answer that doesn't concern this
	// fold never shuts one the person opened (closing is theirs).
	let opened = $state(false);
	const wants = $derived(open || force);
	$effect.pre(() => {
		if (wants) opened = true;
	});
	// Turned true after the page was drawn (an error, a new pick): open it again, even if someone closed it.
	let was = untrack(() => wants);
	$effect(() => {
		const now = wants;
		if (now && !was && box) box.open = true;
		was = now;
	});
	const key = $derived(remember && id ? `fold:${id}` : '');
	function toggled() {
		if (!key || !box) return;
		try {
			localStorage.setItem(key, box.open ? 'open' : 'closed');
		} catch {
			/* not remembered */
		}
	}
	onMount(() => {
		// Remembered over how it starts, never over `force` (it holds an error, or the thing just picked).
		if (key && box && !force) {
			try {
				const saved = localStorage.getItem(key);
				if (saved === 'open' || saved === 'closed') box.open = saved === 'open';
			} catch {
				/* storage blocked: it starts as drawn */
			}
		}
		const mine = (h: string) => {
			const el = root ?? box;
			return !!el && !!h && (h === el.id || h === hid || !!el.querySelector(`[id="${CSS.escape(h)}"]`));
		};
		const fromHash = () => {
			const h = decodeURIComponent(location.hash.slice(1));
			if (box && mine(h)) box.open = true;
		};
		// A link to it pressed again after it was closed fires no hashchange: open it on the click too.
		const onClick = (e: MouseEvent) => {
			const a = (e.target as Element | null)?.closest?.('a[href*="#"]') as HTMLAnchorElement | null;
			if (!a || a.pathname !== location.pathname) return;
			if (box && mine(decodeURIComponent(a.hash.slice(1)))) box.open = true;
		};
		fromHash();
		addEventListener('hashchange', fromHash);
		document.addEventListener('click', onClick);
		return () => {
			removeEventListener('hashchange', fromHash);
			document.removeEventListener('click', onClick);
		};
	});
</script>

{#if variant === 'show'}
	<!-- The `id` is on the body inside the `details`, so a link to it opens the fold without JavaScript too (a browser
	     opens a closed details when a fragment points inside it); the heading's own id opens it with JavaScript. -->
	<section bind:this={root} class={['card', 'ui-fold', 'ui-fold-show', tone === 'quiet' && 'quiet', tone === 'danger' && 'danger-zone', extra]}>
		{#if level === 2}<h2 id={hid}>{title}</h2>{:else if level === 3}<h3 id={hid}>{title}</h3>{:else}<h4 id={hid}>{title}</h4>{/if}
		{#if badge}<div class="ui-fold-line">{@render badge()}</div>{:else if note && noteTone}<p class="ui-fold-line"><StatusBadge tone={noteTone}>{note}</StatusBadge></p>{:else if note}<p class="ui-fold-line">{note}</p>{/if}
		<details bind:this={box} open={wants || opened || undefined} ontoggle={toggled}>
			<summary class="ui-fold-toggle"><span class="ui-fold-show-word">Show</span><span class="ui-fold-hide-word">Hide</span><span class="visually-hidden">{' '}{title}</span></summary>
			<div class="ui-fold-body" {id}>{@render children()}</div>
		</details>
	</section>
{:else}
	<details bind:this={box} class={['card', 'ui-fold', tone === 'quiet' && 'quiet', tone === 'danger' && 'danger-zone', extra]} {id} open={wants || opened || undefined} ontoggle={toggled}>
		<!-- The note goes under the title when both don't fit on one line, and the arrow stays beside them. -->
		<summary><hgroup>
			{#if level === 2}<h2 id={hid}>{title}</h2>{:else if level === 3}<h3 id={hid}>{title}</h3>{:else}<h4 id={hid}>{title}</h4>{/if}
			{#if badge}<p class="ui-fold-note">{@render badge()}</p>{:else if note && noteTone}<p class="ui-fold-note"><StatusBadge tone={noteTone}>{note}</StatusBadge></p>{:else if note}<p class="ui-fold-note">{note}</p>{/if}
		</hgroup></summary>
		{@render children()}
	</details>
{/if}

<style>
	summary {
		flex-wrap: nowrap;
		gap: var(--space-1) var(--space-3);
	}
	summary :is(h2, h3, h4) {
		margin: 0;
		/* A fold is a tool you open, not a section: its title is one size whatever its level (the h3 size). */
		font-size: var(--text-h3);
		/* A long title wraps beside the arrow, never pushing it onto a line of its own (a phone, an email subject). */
		flex: 0 1 auto;
		max-width: 100%;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.ui-fold-note {
		/* Its words stay whole beside a long title: it wraps between them, never inside one. */
		overflow-wrap: normal;
		min-width: min-content;
		flex: 0 1 auto;
		margin: 0;
		color: var(--muted);
		font-weight: var(--weight-regular);
		font-size: var(--text-sm);
	}
	.ui-fold[open] > summary {
		margin-bottom: var(--space-3);
	}
	summary > hgroup { flex: 1 1 0; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 var(--space-3); }
	/*
	 * A fold that people outside the staff can read at a glance: heading, its line, then the Show/Hide control at the heading's right (placed over the
	 * heading row so the card stays one line when folded; in the HTML it still follows the heading). The heading
	 * row keeps room for it, so a long title wraps before it reaches the control.
	 */
	/* Closed, the card is slim (as a closed plain fold is): the padding above and below shrinks, and the control,
	   placed from the same value, stays level with the heading. */
	.ui-fold-show {
		--fold-pad-y: var(--card-pad);
		position: relative;
		padding-block: var(--fold-pad-y);
	}
	.ui-fold-show:not(:has(> details[open])) {
		--fold-pad-y: var(--space-2);
	}
	/* The control is at most "Show" (the wider word), the chevron and their padding (about 88 px): the heading keeps more than
	   that clear on its right, so a title that wraps never runs under it. */
	.ui-fold-show > :is(h2, h3, h4) {
		margin: 0;
		font-size: var(--text-h3);
		min-height: var(--control-h);
		display: flex;
		align-items: center;
		padding-right: calc(var(--space-8) * 2 + var(--space-2));
	}
	.ui-fold-line {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-sm);
	}
	.ui-fold-show > details {
		margin: 0;
	}
	.ui-fold-show > details > summary.ui-fold-toggle {
		position: absolute;
		top: var(--fold-pad-y);
		right: var(--card-pad);
		min-height: var(--control-h);
		min-width: var(--control-h);
		display: inline-flex;
		align-items: center;
		padding: 0 var(--space-2);
		border-radius: var(--radius-btn);
		color: var(--accent-ink);
		font-weight: var(--weight-semibold);
	}
	.ui-fold-show > details > summary.ui-fold-toggle:hover {
		text-decoration: underline;
	}
	/* The chevron goes after the word, pointing down to say "opens below" (app.css draws one before every plain summary). */
	.ui-fold-show > details > summary.ui-fold-toggle::before {
		order: 2;
		margin: 0 0 0 var(--space-2);
		transform: translateY(-0.15em) rotate(45deg);
	}
	.ui-fold-show > details[open] > summary.ui-fold-toggle::before {
		transform: translateY(0.15em) rotate(-135deg);
	}
	.ui-fold-show-word,
	.ui-fold-hide-word {
		order: 1;
	}
	.ui-fold-show > details > summary.ui-fold-toggle .visually-hidden {
		order: 3;
	}
	.ui-fold-show > details[open] .ui-fold-show-word,
	.ui-fold-show > details:not([open]) .ui-fold-hide-word {
		display: none;
	}
	.ui-fold-body {
		margin-top: var(--space-3);
		/* A link to the fold lands on its body: keep the heading in view above it. */
		scroll-margin-top: calc(var(--control-h) + var(--space-8) * 2);
	}
	.ui-fold-body > :global(:last-child) {
		margin-bottom: 0;
	}
	/* Quiet and danger tones are the shared .card.quiet / .card.danger-zone in app.css. */
</style>
