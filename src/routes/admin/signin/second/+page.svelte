<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { page } from '$app/state';
	import { busy } from '$lib/busy';
	import AppOffer from '$lib/components/AppOffer.svelte';
	import BackupCodes from '$lib/components/BackupCodes.svelte';
	import PasskeyButton from '$lib/components/PasskeyButton.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	let { data, form } = $props();
	type Offer = { qr: { path: string; n: number }; key: string; held: string };
	const said = $derived(form as { which: string; message?: string; codes?: string[]; offer?: Offer | null } | null);
	const q = $derived(data.next !== '/admin' ? `&next=${encodeURIComponent(data.next)}` : '');
	const offer = $derived(said?.offer ?? data.offer);
	const kept = $derived(data.waits === 'kept');
</script>

<svelte:head><title>{data.waits === 'code' ? 'Second step' : 'Set up a second step'} • {page.data.program.name}</title></svelte:head>

<div class="second">
	{#if kept}
		<PageHeader title="You’re set" subtitle="From now on you give your second step when you sign in." />
		{#if said?.codes?.length}<Card title="Keep your backup codes" headingId="codes-h"><BackupCodes codes={said.codes} /></Card>
		{:else}<p>Your backup codes were shown once. You can make new ones under Your account.</p>{/if}
		<form method="POST" action="?/goOn{q}" use:enhance={busy}><button class="btn">{said?.codes?.length ? 'I kept them, go on' : 'Go on'}</button></form>
	{:else if data.waits === 'code'}
		<PageHeader title="Second step" subtitle="Hi {data.person}. Your password was right. Now show it’s you." />
		{#if said?.message}<Notice tone="error" focus>{said.message}</Notice>{/if}
		{#if data.has.passkey}
			<form method="POST" action="?/passkey{q}" use:enhance={busy} class="card">
				<PasskeyButton what="in" label="Use your passkey" main without="Your passkey needs a browser with scripts on, at this program’s own address. Use a code instead." />
			</form>
		{/if}
		<form method="POST" action="?/code{q}" use:enhance={busy} class="card">
			<Field id="code" label={data.has.app ? 'Code from your app' : 'Backup code'} hint={data.has.app ? 'Or one of your backup codes.' : undefined} error={said?.which === 'code' ? ' ' : null}>
				{#snippet control(a)}<input type="text" name="code" {...a} autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="20" required />{/snippet}
			</Field>
			<button class="btn" class:quiet={data.has.passkey}>Go on</button>
		</form>
		<p class="muted lost">Lost your phone and your codes? An administrator can take the second step away, under Settings, People. If you are the only administrator, whoever runs the server can: the README says how.</p>
	{:else}
		<PageHeader title="Set up a second step" subtitle="Hi {data.person}. Your role needs more than a password to sign in. Choose one way. It takes a minute, once." />
		{#if said?.message}<Notice tone="error" focus>{said.message}</Notice>{/if}
		{#if data.passkeys}
			<Card title="A passkey" headingId="pk-h">
				<p>Your fingerprint, your face or this device’s PIN. The quickest way, and nobody can trick it out of you.</p>
				<form method="POST" action="?/addPasskey{q}" use:enhance={busy}><PasskeyButton what="add" label="Make a passkey" main without="This browser can’t make one here. Use an authenticator app." /></form>
			</Card>
		{/if}
		<Card title="An authenticator app" headingId="app-h">
			{#if offer && 'qr' in offer}
				<form method="POST" action="?/app{q}" use:enhance={busy}><AppOffer {offer} error={said?.which === 'app' ? ' ' : null} /><button class="btn" class:quiet={data.passkeys}>Turn it on</button></form>
			{:else if offer}<Notice tone="error"><p>{offer.problem}</p></Notice>{/if}
		</Card>
	{/if}
	<form method="POST" action="/admin/signin?/signout"><button class="btn quiet">Sign in as somebody else</button></form>
</div>

<style>
	.second { max-width: 34rem; margin-inline: auto; display: grid; gap: var(--space-4); }
	.lost { margin: 0; font-size: var(--text-sm); }
	@media print { .second > form { display: none; } }
</style>
