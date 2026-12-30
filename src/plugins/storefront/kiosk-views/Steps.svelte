<script lang="ts">
	// Where the customer is, of the four steps.
	let { current }: { current: string } = $props();
	const STEPS = [
		{ key: 'dates', label: 'Dates' },
		{ key: 'gear', label: 'Gear' },
		{ key: 'invoice', label: 'Invoice' },
		{ key: 'details', label: 'Your details' }
	];
</script>

<nav class="steps" aria-label="Steps">
	<ol>
		{#each STEPS as s, i (s.key)}
			<li aria-current={s.key === current ? 'step' : undefined} class:done={STEPS.findIndex((x) => x.key === current) > i}><span class="n" aria-hidden="true">{i + 1}</span> {s.label}</li>
		{/each}
	</ol>
</nav>

<style>
	.steps ol { list-style: none; margin: 0 0 var(--space-4); padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); color: var(--muted); }
	.steps li { display: inline-flex; align-items: center; gap: var(--space-2); }
	/* Today's checklist numbers its .steps with a counter in app.css; these steps carry their own number. */
	.steps li::before { content: none; }
	.steps .n { display: inline-grid; place-items: center; width: 1.75rem; height: 1.75rem; border-radius: 50%; border: 2px solid currentColor; font-weight: var(--weight-bold); font-size: var(--text-sm); }
	.steps li[aria-current='step'] { color: var(--text); font-weight: var(--weight-bold); }
	.steps li[aria-current='step'] .n { background: var(--accent); color: var(--on-accent); border-color: var(--accent-ink); }
	.steps li.done { color: var(--text); }
</style>
