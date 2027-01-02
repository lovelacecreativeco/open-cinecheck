<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Field from '$lib/components/ui/Field.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	let { data, form } = $props();
	const e = $derived((form?.errors ?? {}) as Record<string, string>);
</script>

<svelte:head><title>Choose your password • {data.program.name}</title><meta name="robots" content="noindex" /></svelte:head>

<div class="choose">
	{#if data.person}
		<PageHeader title="Choose your password" subtitle="{data.person.name}, this is for signing in to {data.program.name}." />
		{#if data.other}<Notice tone="info">{data.other} is signed in on this computer. Choosing a password signs them out here.</Notice>{/if}
		<form method="POST" action="?/choose" use:enhance={busy} class="card">
			<!-- So a password manager saves it under the right name. -->
			<Field id="email" label="You sign in with">{#snippet control(a)}<input type="email" name="email" {...a} value={data.person!.email} readonly autocomplete="username" />{/snippet}</Field>
			<Field id="password" label="New password" hint="At least 10 characters. A few words in a row are easy to remember." error={e.password}>{#snippet control(a)}<input type="password" name="password" {...a} autocomplete="new-password" minlength="10" required />{/snippet}</Field>
			<Field id="again" label="The same again" error={e.again}>{#snippet control(a)}<input type="password" name="again" {...a} autocomplete="new-password" required />{/snippet}</Field>
			<button class="btn">Save and sign in</button>
		</form>
	{:else}
		<PageHeader title="This link doesn’t work any more" subtitle="It works once, for three days, and a newer one takes its place." />
		<p>Already chose your password? <a href="/admin/signin">Sign in</a>. Otherwise ask an administrator for a new link: it is under Settings, People.</p>
	{/if}
</div>

<style>
	.choose { max-width: 28rem; margin-inline: auto; }
</style>
