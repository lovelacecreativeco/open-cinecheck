<script lang="ts">
	// Every email the program sends by itself: what makes it go, who gets it, and its switch. Plain forms: works
	// without JavaScript.
	import { enhance } from '$lib/enhance';
	import { page } from '$app/state';
	import { busy } from '$lib/busy';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	let { data } = $props();
	const saved = $derived(page.url.searchParams.get('saved'));
	const which = $derived(data.groups.flatMap((g) => g.rows).find((e) => e.id === saved));
</script>

<svelte:head><title>Automatic emails • {data.program.name}</title></svelte:head>

<PageHeader title="Automatic emails" crumbs={[{ href: '/admin/settings', label: 'Settings' }, { href: '/admin/settings/email', label: 'Email' }]}>
	{#snippet sub()}Every email the program sends by itself. Turn off the ones you don’t want, or change what they say. Installed plugins add theirs here.{/snippet}
</PageHeader>

{#if which}<Notice tone="ok" focus><p>“{which.label}” is {which.on ? 'on' : 'off'}.</p></Notice>{/if}
{#if !data.ready}<Notice tone="warn"><p>Email isn’t set up, so none of these are sent. <a href="/admin/settings/email">Choose how to send email</a></p></Notice>{/if}

{#each data.groups as g, n (g.name)}
	<Card title={g.name} headingId="group-{n}">
		<ul class="plain emails">
			{#each g.rows as e (e.id)}
				<li id={e.id.replace('.', '-')}>
					<div class="what">
						<strong><a href="/admin/settings/email/automatic/{e.id}">{e.label}</a></strong>
						<StatusBadge tone={e.on ? 'ok' : 'neutral'}>{e.on ? 'On' : 'Off'}</StatusBadge>
						{#if e.custom}<span class="muted">Your words</span>{/if}
						<p class="muted">{e.when}. Goes to: {e.to.charAt(0).toLowerCase() + e.to.slice(1)}.{#if e.without}{' '}{e.without}{/if}</p>
					</div>
					<form method="POST" action="?/switch" use:enhance={busy}>
						<input type="hidden" name="id" value={e.id} />
						<button class="btn quiet small" name="on" value={e.on ? 'no' : 'yes'}>{e.on ? 'Turn off' : 'Turn on'}<span class="visually-hidden">: {e.label}</span></button>
					</form>
				</li>
			{/each}
		</ul>
	</Card>
{/each}

<Card title="Using another tool instead" headingId="tool-h">
	<p>Each of these moments is also an event, whether its email is on or off. Turn an email off here, and let another tool answer the event: the <a href="/admin/settings/plugins">Webhooks plugin</a> sends events to any address you give it.</p>
</Card>

<style>
	.emails { list-style: none; margin: 0; padding: 0; }
	.emails li { display: flex; gap: var(--space-3); align-items: center; justify-content: space-between; padding: var(--space-3) 0; border-bottom: 1px solid var(--line); }
	.emails li:last-child { border-bottom: 0; }
	.what { min-width: 0; overflow-wrap: anywhere; }
	.what p { margin: var(--space-1) 0 0; }
	.emails form { flex: none; }
</style>
