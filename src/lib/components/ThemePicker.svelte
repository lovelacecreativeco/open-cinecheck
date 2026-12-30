<!-- @component
Light, dark or the device's own, for this device: a plain form, so it works without JavaScript; with it, choosing is
enough. It stands on Your account for the staff, and in the footer of a page for anyone else.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `scheme` | `string` | required | What this device has now: `device`, `light` or `dark`. |
| `next` | `string` | required | The page to come back to. |

It takes no snippets.

```svelte
<ThemePicker scheme={data.scheme} next="/admin/me" />
```
-->
<script lang="ts">
	let { scheme, next }: { scheme: string; next: string } = $props();
</script>

<form method="POST" action="/scheme" class="theme-form">
	<input type="hidden" name="next" value={`${next}#theme-pick`} />
	<label for="theme-pick">Theme</label>
	<select id="theme-pick" name="scheme" onchange={(e) => e.currentTarget.form?.requestSubmit()}>
		<option value="device" selected={scheme === 'device'}>Match my device</option>
		<option value="light" selected={scheme === 'light'}>Light</option>
		<option value="dark" selected={scheme === 'dark'}>Dark</option>
	</select>
	<noscript><button class="btn quiet small">Set</button></noscript>
</form>
