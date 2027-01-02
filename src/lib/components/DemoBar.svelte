<!-- @component
The bar on top of every page of a demo server (opencinecheck.com/docs/hosting/demo), and of no other. It says that
this is a demo, goes between the staff's side and the other side, and leads to the emails and to starting over. It
wears a color of its own (`--stage`), so nobody takes it for a part of the program.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `demo` | `{ kind: 'rental' \| 'school'; mails: number; note?: string } \| null` | required | The visitor's copy, and what whoever runs the server says to visitors (`DEMO_NOTE`), on a line under the bar. Null before they have one: then only the name shows. |
| `path` | `string` | required | The page this is, to mark where the visitor stands. |
| `search` | `string` | `''` | What follows it in the address, to come back to after Hide. |
| `others` | `string` | `'Customers'` | What the people on the other side are called. |
| `staffHref` | `string` | `'/admin'` | Where Staff leads: back to the record a shared page belongs to. |
| `locked` | `boolean` | `false` | The screen is locked as a kiosk, so there are no two sides to go between. |

It takes no snippets.

```svelte
<DemoBar demo={data.demo} path={data.path} others="Students" />
```
-->
<script lang="ts">
	import { enhance } from '$lib/enhance';
	import Icon from './Icon.svelte';
	type Props = { demo: { kind: 'rental' | 'school'; mails: number; note?: string } | null; path: string; search?: string; others?: string; staffHref?: string; locked?: boolean };
	let { demo, path, search = '', others = 'Customers', staffHref = '/admin', locked = false }: Props = $props();
	// With JavaScript the note goes at once and the page stays as it is, with what was typed on it.
	let hidden = $state(false), bar: HTMLElement;
	const front = $derived(path === '/demo' || path.startsWith('/demo/'));
	// The demo's own pages stand outside the copy, so they don't know its words.
	const them = $derived(front && demo ? (demo.kind === 'rental' ? 'Customers' : 'Students') : others);
	const staffSide = $derived(path === '/admin' || path.startsWith('/admin/'));
</script>

<div class="demo-bar" role="region" aria-label="Demo" tabindex="-1" bind:this={bar}>
	<p class="who">
		<span class="brand-mark" aria-hidden="true">OC</span>
		<span class="name">Open CineCheck</span>
		<span class="tag">Demo</span>
		<!-- The demo's own page says it itself. -->
		{#if demo && !front}<span class="whose">{demo.kind === 'rental' ? 'Rental house' : 'School'}. Only you see it.</span>{/if}
	</p>
	{#if demo}
		{#if !locked}
			<nav class="sides" aria-label="See it as">
				<a href={staffHref} aria-current={staffSide ? 'true' : undefined} data-sveltekit-reload={front || undefined}>Staff</a>
				<a href="/" aria-current={!staffSide && !front ? 'true' : undefined} data-sveltekit-reload={front || undefined}>{them}</a>
			</nav>
		{/if}
		<nav class="ways" aria-label="Your demo">
			<a href="/demo/emails" aria-current={path === '/demo/emails' ? 'page' : undefined} title="Emails it would have sent" data-sveltekit-reload><Icon name="mail" /><span class="word">Emails</span>{#if demo.mails}{' '}<span class="count">{demo.mails}</span>{/if}</a>
			<a href="/demo" aria-current={path === '/demo' ? 'page' : undefined} title="Switch or start over" data-sveltekit-reload><Icon name="swap" /><span class="word">Switch or start over</span></a>
		</nav>
	{/if}
	<!-- On every page, for whoever waits for one. The demo's first page says it in its own top. -->
	{#if demo?.note && path !== '/demo' && !hidden}
		<form class="note" method="POST" action="/demo?/hide" use:enhance={() => { hidden = true; bar.focus(); return () => {}; }}>
			<Icon name="clock" /><span>{demo.note}</span>
			<input type="hidden" name="next" value={`${path}${search}`} /><button aria-label="Hide this note">Hide</button>
		</form>
	{/if}
</div>

<style>
	/* Dark in both themes: the tokens inside answer as they do in dark, on the demo's own color. */
	.demo-bar { color-scheme: dark; display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: var(--space-1) var(--space-4); grid-template-rows: minmax(2.75rem, auto); padding: var(--space-1) var(--space-4); background: var(--stage); color: var(--on-stage); font-size: var(--text-sm); }
	.who { display: flex; align-items: center; gap: var(--space-2); min-width: 0; max-width: none; margin: 0; white-space: nowrap; }
	.who .brand-mark { width: 1.75rem; height: 1.75rem; font-size: var(--text-2xs); box-shadow: none; }
	.name { font-weight: var(--w-emph); }
	.tag { padding: 0 var(--space-2); border-radius: var(--radius-xs); background: var(--stage-raised); font-size: var(--text-xs); font-weight: var(--w-emph); line-height: 1.375rem; }
	.whose { margin-inline-start: var(--space-2); color: var(--on-stage-quiet); overflow: hidden; text-overflow: ellipsis; }
	/* The two sides: one groove, and the side you are on lies in it like a key. */
	.sides { grid-column: 2; display: flex; padding: var(--space-1); border-radius: calc(var(--radius) + var(--space-1)); background: var(--stage-groove); }
	.sides a { display: inline-flex; align-items: center; justify-content: center; min-height: 2rem; padding: 0 var(--space-4); border-radius: var(--radius); color: var(--on-stage-quiet); font-weight: var(--w-ui); text-decoration: none; transition: background-color var(--fast) var(--ease), color var(--fast) var(--ease); }
	.sides a:hover { color: var(--on-stage); }
	.sides a[aria-current] { background: var(--on-stage); color: var(--stage); font-weight: var(--w-emph); }
	.ways { grid-column: 3; display: flex; justify-content: flex-end; gap: var(--space-1); margin-inline-end: calc(var(--space-2) * -1); white-space: nowrap; }
	.ways a { display: inline-flex; align-items: center; justify-content: center; gap: var(--space-2); min-height: 2.25rem; padding: 0 var(--space-3); border-radius: var(--radius); color: var(--on-stage); font-weight: var(--w-ui); text-decoration: none; transition: background-color var(--fast) var(--ease); }
	.ways a:hover, .ways a[aria-current] { background: var(--stage-raised); }
	.ways :global(.icon) { width: 1.125rem; height: 1.125rem; }
	.count { min-width: 1.375rem; padding: 0 var(--space-1); border-radius: var(--radius-pill); background: var(--on-stage); color: var(--stage); font-size: var(--text-xs); font-weight: var(--w-emph); line-height: 1.375rem; text-align: center; font-variant-numeric: tabular-nums; }
	/* What the server's owner says, on a line of its own from edge to edge. */
	.note { grid-column: 1 / -1; display: flex; align-items: flex-start; justify-content: center; gap: var(--space-2); max-width: none; margin: 0 calc(var(--space-4) * -1) calc(var(--space-1) * -1); padding: var(--space-1) var(--space-4); background: var(--stage-groove); color: var(--on-stage-quiet); font-size: var(--text-xs); line-height: 1.25rem; overflow-wrap: anywhere; }
	.note :global(.icon) { flex: none; width: 1rem; height: 1rem; margin-top: 0.125rem; }
	.note button { position: relative; flex: none; min-height: 0; padding: 0; border: 0; background: none; color: var(--on-stage); font: inherit; font-weight: var(--w-ui); text-decoration: underline; text-underline-offset: 0.2em; cursor: pointer; }
	.note button::after { content: ''; position: absolute; inset: -0.25rem -0.75rem; } /* room for a thumb */
	.demo-bar:focus { outline: none; }
	.demo-bar :is(a, button):focus-visible { outline: 2px solid var(--on-stage); outline-offset: 2px; }
	@media (max-width: 71.99rem) { .whose { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); } }
	/* On a phone: one line. The word Demo stands for the name, and the two ways are icons, their words still read out. */
	@media (max-width: 47.99rem) {
		.demo-bar { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-2); padding-inline: var(--space-3); }
		.who { min-height: 3rem; }
		.note { flex: 1 0 calc(100% + 2 * var(--space-3)); justify-content: flex-start; margin-inline: calc(var(--space-3) * -1); padding-inline: var(--space-3); }
		.note button { margin-inline-start: auto; }
		.demo-bar:has(.sides) :is(.brand-mark, .name) { display: none; }
		.demo-bar:has(.sides) .tag { background: none; padding-inline: 0 var(--space-1); font-size: var(--text-sm); }
		.sides { margin-inline: auto; }
		.sides a { position: relative; min-height: 2.375rem; padding: 0 var(--space-3); }
		.sides a::after { content: ''; position: absolute; inset: -3px 0; } /* a thumb may land on the groove too */
		.ways { gap: 0; margin-inline-start: auto; }
		.demo-bar:has(.sides) .ways { margin-inline-start: 0; }
		.ways a { position: relative; min-width: 2.75rem; min-height: 2.75rem; padding: 0; }
		.word { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
		.count { position: absolute; inset: 0 0 auto auto; min-width: 1.125rem; font-size: 0.6875rem; line-height: 1.125rem; }
	}
	@media print { .demo-bar { display: none; } }
</style>
