<script lang="ts">
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import PasskeyButton from '$lib/components/PasskeyButton.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	let { data, form } = $props();
</script>

<svelte:head><title>Unlock this screen</title></svelte:head>
<PageHeader title="Unlock this screen" back={{ href: data.locked, label: 'Back to this screen' }} subtitle="This screen is locked to one page. Staff: type your password to unlock it." />
<Card title="Unlock" headingId="unlock-h">
	{#if form?.message}<Notice tone="error" focus>{form.message}</Notice>{/if}
	<form method="POST" action="?/unlock">
		<Field id="kiosk-pw" label="Password" error={form?.message ? ' ' : null}>
			{#snippet control(a)}<input type="password" name="password" {...a} autocomplete="current-password" required />{/snippet}
		</Field>
		{#if data.second}
			<Field id="kiosk-code" label="Code from your app" hint="Or one of your backup codes.">
				{#snippet control(a)}<input type="text" name="code" {...a} autocomplete="one-time-code" maxlength="20" required />{/snippet}
			</Field>
		{/if}
		<div class="field"><button class="btn">Unlock</button></div>
	</form>
	{#if data.passkey}<form method="POST" action="?/unlock"><PasskeyButton what="in" label="Unlock with your passkey" /></form>{/if}
</Card>
