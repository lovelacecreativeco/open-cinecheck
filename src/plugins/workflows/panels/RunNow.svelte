<script lang="ts">
	// Runs a workflow with a schedule once, now.
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	import { addresses, type EditorView } from '../editor-page.ts';
	let { d }: { d: EditorView } = $props();
</script>

<ConfirmDialog action={addresses(d.id).post('now')} title="Run it once now?" trigger="Run it now" confirm="Run it now" danger={false} small><p>It does all of it for real, one more time than its schedule. To see first what that would be, press Try it.</p>{#snippet fields()}<input type="hidden" name="press" value={d.press} />{/snippet}</ConfirmDialog>
