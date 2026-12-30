<script lang="ts">
	// Every Settings page sits in one wrapper, so its forms read as rows of label and box (app.css, "Rows").
	let { children } = $props();
</script>

<div class="settings-page">{@render children()}</div>
