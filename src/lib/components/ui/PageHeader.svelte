<!-- @component
The top of a page: where it sits and its title on the left, its actions on the right, and a line about the page
under the bar. Every page uses it, so none writes this markup itself.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `title` | `string` | none | The title. |
| `heading` | `Snippet` | none | The title with markup, in place of `title`. |
| `eyebrowClass` | `string` | none | Extra classes on the `context` line. |
| `context` | `Snippet` | none | Markup that says where you are, above the title. |
| `back` | `Link` | none | One link back. |
| `crumbs` | `Link[]` | none | The pages above this one, each a link. |
| `trail` | `Snippet` | none | Crumbs with markup, in place of `crumbs`. |
| `crumbsClass` | `string` | none | Extra classes on the crumbs. |
| `subtitle` | `string` | none | A line about the page, under the bar. |
| `sub` | `Snippet` | none | That line with markup. |
| `status` | `Snippet` | none | A badge beside the title. |
| `actions` | `Snippet` | none | Buttons on the right, with one main button at most. |
| `class` | `string` | none | Extra classes on the header. |

Snippets: `heading`, `context`, `trail`, `sub`, `status`, `actions`.

```svelte
<PageHeader title="Tripod" back={{ href: '/admin/models', label: 'Models' }}>
  {#snippet actions()}<a class="btn" href="/admin/bookings/new">New booking</a>{/snippet}
</PageHeader>
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	type Link = { href: string; label: string };
	type Props = {
		title?: string;
		heading?: Snippet;
		eyebrowClass?: string;
		context?: Snippet;
		back?: Link;
		crumbs?: Link[];
		trail?: Snippet;
		crumbsClass?: string;
		subtitle?: string;
		sub?: Snippet;
		/** Shown beside the title (a status badge). */
		status?: Snippet;
		/** Buttons and menus on the right. */
		actions?: Snippet;
		class?: string;
	};
	let { title, heading, eyebrowClass, context, back, crumbs, trail, crumbsClass, subtitle, sub, status, actions, class: extra }: Props = $props();
</script>

<header class={['page-head', extra]}>
	<div class="head-main">
		{#if trail}
			<nav class={['crumbs', crumbsClass]} aria-label="Breadcrumb">{@render trail()}</nav>
		{:else if crumbs?.length}
			<nav class={['crumbs', crumbsClass]} aria-label="Breadcrumb">
				{#each crumbs as c, i (c.href)}{#if i}{' '}<span aria-hidden="true">›</span>{' '}{/if}<a href={c.href}>{c.label}</a>{/each}
			</nav>
		{:else if back}
			<p class={['back', crumbsClass]}><a href={back.href}>← {back.label}</a></p>
		{/if}
		{#if context}<p class={['eyebrow', eyebrowClass]}>{@render context()}</p>{/if}
		{#if status}<div class="head-line"><h1>{#if heading}{@render heading()}{:else}{title}{/if}</h1>{@render status()}</div>{:else}<h1>{#if heading}{@render heading()}{:else}{title}{/if}</h1>{/if}
	</div>
	{#if actions}<div class="head-actions">{@render actions()}</div>{/if}
</header>
{#if sub}<p class="sub page-sub">{@render sub()}</p>{:else if subtitle}<p class="sub page-sub">{subtitle}</p>{/if}
