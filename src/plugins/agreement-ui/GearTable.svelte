<script lang="ts">
	// The table of gear an agreement is signed for, as it prints: in groups, codes and kit contents under a name, sums
	// at the foot. One made of data, so the page and the paper can't say different things.
	import Blocks from '$lib/components/Blocks.svelte';
	import type { BlocksPage, DocumentTable } from '$lib/plugin-api';
	let { table, label }: { table: DocumentTable; /** What the table is, for a screen reader and as its heading. */ label: string } = $props();
	const page = $derived.by((): BlocksPage => {
		// A box to tick is for paper: its column is left out here. On a screen the name comes first, then what tells pieces
		// apart, then the figures, so on a phone each row starts with the gear and the sums stand under the figures.
		const all = table.columns.map((c, i) => (c.check ? -1 : i)).filter((i) => i >= 0), figure = (i: number) => table.columns[i].align === 'right';
		const show = [...all.filter((i) => !figure(i)), ...all.filter(figure)], name = show[0];
		return {
			title: label,
			blocks: [{
				type: 'table', caption: label,
				columns: show.map((i) => table.columns[i].label),
				rows: table.rows.map((r) => {
					if ('group' in r) return { cells: [], heading: { text: r.group, value: r.value } };
					const cells = Array.isArray(r) ? r : r.cells, sub = Array.isArray(r) ? [] : (r.sub ?? []);
					return { cells: show.map((i) => (i === name && sub.length ? { text: cells[i] ?? '', note: sub.join(' • ') } : (cells[i] ?? ''))) };
				}),
				foot: (table.totals ?? []).map((t) => [t.label, t.value])
			}]
		} as BlocksPage;
	});
</script>

<Blocks {page} nested within={label} />
