<!-- @component
What a form is for, as boxes nobody sees: its action, its own name (so an answer is said at the form it came from), and any numbers that go with it.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `action` | `string` | none | The plugin's action the form asks for. |
| `of` | `string` | none | The form's own name on the page. |
| `extra` | `Record<string, string \| number>` | `{}` | More that goes with it, like the rental it is about. |

It takes no snippets.

```svelte
<form method="POST" action="?/act"><FormName action="signout" of="signout" /><button>Sign out</button></form>
```
-->
<script lang="ts">
	let { action, of, extra = {} }: { action: string; of: string; extra?: Record<string, string | number> } = $props();
</script>

<input type="hidden" name="_action" value={action} />
<input type="hidden" name="_form" value={of} />
{#each Object.entries(extra) as [k, v] (k)}<input type="hidden" name={k} value={v} />{/each}
