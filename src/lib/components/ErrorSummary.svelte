<!-- @component
The list of what to fix after a post that failed. It takes the focus, and each line links to its field, so
somebody with a keyboard or a screen reader starts at the problem. With no errors nothing is drawn.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `errors` | `Record<string, string> \| null \| undefined` | required | An error by the field's id. |
| `labels` | `Record<string, string>` | required | The field's name by its id. |
| `brief` | `string[]` | `[]` | Fields whose message is long and stands under the field already: here only their name shows. |

It takes no snippets.

```svelte
<ErrorSummary errors={form?.errors} labels={{ email: 'Email', name: 'Name' }} />
```
-->
<script lang="ts">
	import Icon from './Icon.svelte';
	// The list of what to fix, focused after a failed post, each linked to its field.
	// `brief`: fields whose message is long and already said under the field (a rule's refusal): here only their
	// name, as a link to it, so the sentence shows once.
	let { errors, labels, brief = [] }: { errors: Record<string, string> | null | undefined; labels: Record<string, string>; brief?: string[] } = $props();
	const list = $derived(Object.entries(errors ?? {}));
</script>

{#if list.length}
	<!-- svelte-ignore a11y_autofocus -->
	<div class="notice error" role="alert" tabindex="-1" autofocus>
		<Icon name="stop" />
		<div class="body">
		<h2>{list.length === 1 ? 'One thing to fix' : `${list.length} things to fix`}</h2>
		<ul class="fix-list">
			{#each list as [key, msg] (key)}
				<li><a href="#{key}">{labels[key] ?? key}: {brief.includes(key) ? 'see the note under it' : msg}</a></li>
			{/each}
		</ul>
		</div>
	</div>
{/if}

<style>
	/* Each link sits inline in its line, so a bullet stays beside the first line of a link that wraps (a phone's
	   larger tap target on links in lists made them inline blocks, and the bullet dropped to the last line). */
	.fix-list li > a { display: inline; }
</style>
