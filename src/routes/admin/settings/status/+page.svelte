<script lang="ts">
	// What runs by itself and whether it works, trouble first. Read only: each line leads to where it is fixed.
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	let { data } = $props();
	const bad = $derived(data.checks.filter((c) => c.state === 'error' || c.state === 'warn').length);
	const TONE = { ok: 'ok', warn: 'warn', error: 'danger', off: 'neutral' } as const;
	const WORD = { ok: 'Working', warn: 'Look at this', error: 'Not working', off: 'Off' } as const;
	const word = (c: { key: string; state: keyof typeof WORD }) => (c.key === 'backup' && c.state === 'off' ? 'Not known here' : WORD[c.state]);
</script>

<svelte:head><title>System status • {data.program.name}</title></svelte:head>

<PageHeader title="System status" crumbs={[{ href: '/admin/settings', label: 'Settings' }]} subtitle={bad ? `${bad} ${bad === 1 ? 'thing needs' : 'things need'} a look.` : 'Everything that runs by itself is working.'} />

<ul class="checks list-panel">
	{#each data.checks as c (c.key)}
		<li>
			<span class="name"><strong>{c.name}</strong> <StatusBadge tone={TONE[c.state]}>{word(c)}</StatusBadge></span>
			<span class="says">{c.says}{#if c.action}{' '}<a href={c.action.href}>{c.action.label}</a>{/if}</span>
		</li>
	{/each}
</ul>
<p class="card muted">For the day the app itself is down, print <a href="/admin/paper">today on paper</a> each morning: the day’s list and blank forms.</p>

<style>
	.checks { list-style: none; padding: 0; margin: 0 0 var(--stack-gap); }
	.checks li { display: grid; gap: var(--space-1) var(--space-4); grid-template-columns: minmax(0, 1fr); padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--line); }
	.checks li:last-child { border-bottom: 0; }
	.name { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
	.says { overflow-wrap: anywhere; }
	@media (min-width: 40rem) { .checks li { grid-template-columns: 16rem minmax(0, 1fr); } }
</style>
