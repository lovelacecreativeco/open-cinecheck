<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { page } from '$app/state';
	import { busy } from '$lib/busy';
	import PasskeyButton from '$lib/components/PasskeyButton.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	let { data, form } = $props();
</script>

<svelte:head><title>Sign in • {page.data.program.name}</title></svelte:head>

<div class="signin">
<PageHeader title="Sign in" subtitle="For the people who run the counter." />
{#if form?.message}<Notice tone="error" focus>{form.message}</Notice>{:else if data.ssoMessage}<Notice tone="error" focus>{data.ssoMessage}</Notice>{/if}
{#if data.passkeys}
	<form method="POST" action="?/passkey" use:enhance={busy} class="pass">
		{#if data.next !== '/admin'}<input type="hidden" name="next" value={data.next} />{/if}
		<PasskeyButton what="in" label="Sign in with a passkey" />
	</form>
{/if}
{#if data.ways.length}
	<div class="ways">
		{#each data.ways as w (w.id)}<a class="btn quiet" href="/signin/with/{w.id}{data.next !== '/admin' ? `?next=${encodeURIComponent(data.next)}` : ''}" data-sveltekit-reload>Sign in with {w.label}</a>{/each}
	</div>
	<p class="or muted">Or with your password</p>
{/if}
<form method="POST" action="?/signin" use:enhance={busy} class="card">
	{#if data.next !== '/admin'}<input type="hidden" name="next" value={data.next} />{/if}
	<Field id="email" label="Email" error={form?.message ? ' ' : null}>
		{#snippet control(a)}<input type="email" name="email" maxlength="120" {...a} defaultValue={form?.email ?? ''} autocomplete="username" required />{/snippet}
	</Field>
	<Field id="password" label="Password">
		{#snippet control(a)}<input type="password" name="password" {...a} autocomplete="current-password" required />{/snippet}
	</Field>
	<button class="btn">Sign in</button>
</form>
<p class="muted forgot">Forgot your password? An administrator can give you a link to choose a new one, under Settings, People. If you are the only administrator, whoever runs the server can: the README says how, under “Locked out?”.</p>
</div>

<style>
	.signin { max-width: 28rem; margin-inline: auto; }
	.forgot { margin-block-start: var(--space-3); font-size: var(--text-sm); }
	.pass { display: grid; margin-block-end: var(--space-3); }
	.pass:empty { display: none; }
	.ways { display: grid; gap: var(--space-2); margin-block-end: var(--space-3); }
	/* "Or with your password" between two rules, so the two ways read as two ways. */
	.or { display: flex; align-items: center; gap: var(--space-3); margin-block: var(--space-3); font-size: var(--text-sm); }
	.or::before, .or::after { content: ''; flex: 1; border-top: 1px solid var(--line); }
</style>
