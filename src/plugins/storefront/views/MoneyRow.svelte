<script lang="ts">
	// One line of a total.
	let { label, value, strong = false }: { label: string; value: string; strong?: boolean } = $props();
</script>

<tr class:strong><th scope="row">{label}</th><td>{value}</td></tr>
