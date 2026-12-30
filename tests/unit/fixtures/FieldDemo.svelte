<script lang="ts">
	import Field from '../../../src/lib/components/ui/Field.svelte';
	let { hint }: { hint: string } = $props();
</script>

<Field id="g" label="Group" {hint}>{#snippet control(a)}<input type="text" name="g" {...a} />{/snippet}</Field>
