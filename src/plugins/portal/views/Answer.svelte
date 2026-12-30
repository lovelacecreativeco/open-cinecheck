<script lang="ts">
	// What a post answered, said at the form it came from. Mistakes in its boxes are said at the boxes instead.
	import Notice from '$lib/components/ui/Notice.svelte';
	import type { PortalAnswer } from '../index.ts';
	let { form, of }: { form: PortalAnswer; of: string } = $props();
</script>

{#if form?._form === of && form.message && !form.errors}<Notice tone={form.ok ? 'ok' : 'error'} focus>{form.message}</Notice>{/if}
