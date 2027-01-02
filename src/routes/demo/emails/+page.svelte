<script lang="ts">
	import { whenText } from '$lib/format';
	import Card from '$lib/components/ui/Card.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	let { data } = $props();
</script>

<svelte:head><title>Emails • Try Open CineCheck</title></svelte:head>

<div class="mails">
<PageHeader title="Emails it would have sent" subtitle="This is a demo, so none of these went to anybody. The newest is first." />
<p><a href="/demo">Back to your demo</a></p>
{#if data.mails.length}
	{#each data.mails as m, i (i)}
		<Card title={m.subject} headingId="m{i}-h" as="article">
			<p class="muted">To {m.to} • {whenText(m.at)}{#if m.files.length} • With {m.files.join(', ')}{/if}</p>
			<p class="text">{#each m.parts as p, n (n)}{#if p.href}<a href={p.href} data-sveltekit-reload>{p.text}</a>{:else}{p.text}{/if}{/each}</p>
		</Card>
	{/each}
{:else}
	<EmptyState title="None yet">{data.kind === 'rental' ? 'Email a customer their invoice, or ask for a sign-in link on the website’s account page' : 'On Home, under “Needs attention”, press “Write to them now”'}: what would be emailed shows here.</EmptyState>
{/if}
</div>

<style>
	.mails { max-width: 46rem; margin-inline: auto; }
	.text { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; }
</style>
