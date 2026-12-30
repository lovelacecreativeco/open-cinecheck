<script lang="ts">
	import { at } from '$lib/addresses';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import SignForm from '../agreement-ui/SignForm.svelte';
	import { periodWords } from './words';
	type Period = { key: string; from: string | null; to: string | null };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const who = $derived(data.borrower as { id: number; name: string } | undefined);
	const text = $derived(data.text as { version: number; title: string } | undefined);
	const answer = $derived(form as { message?: string; changed?: boolean; errors?: Record<string, string> } | null);
</script>

{#if data.missing || !who || !text}
	<PageHeader title="Sign the user agreement" back={{ href: '/admin/borrowers', label: String(data.people ?? 'Borrowers') }} />
	<EmptyState>That person doesn’t exist.</EmptyState>
{:else}
	<PageHeader title={text.title} back={data.locked ? undefined : { href: at(data.back as string), label: 'Back' }} subtitle="{who.name}, read each part and tick it, then sign at the bottom. {periodWords(data.period as Period)}" />
	{#if data.done}
		<Notice tone="ok" title="Signed. Thank you." focus>Hand the screen back to staff.</Notice>
	{:else if data.signed}
		<Notice tone="ok">Already signed for this period.{#if !data.locked}{' '}<a href={at(data.back as string)}>Go back</a>.{/if}</Notice>
	{:else}
		{#if data.after}<Notice tone="ok" title="Your {data.after} is signed." focus>One more: the program’s user agreement. Then hand the screen back.</Notice>{/if}
		{#if answer?.message && !answer.errors}<Notice tone={answer.changed ? 'warn' : 'error'} focus>{answer.message}</Notice>{/if}
		{#if data.termsChanged && !answer?.message}<Notice tone="warn" focus>{data.termsChanged}</Notice>{/if}
		{#if Number(data.termsCount) > 0}<p class="muted terms-note">The last {Number(data.termsCount) === 1 ? 'part is' : `${data.termsCount} parts are`} the program’s terms. They print on your signed copy, so tick {Number(data.termsCount) === 1 ? 'it' : 'each'} too.</p>{/if}
		{#key `${data.termsPrint}|${text.version}`}
			<SignForm sections={data.sections as never} version={text.version} nameOnFile={who.name} form={answer?.errors ? (answer as never) : null} button="Sign the agreement">
				{#snippet fields()}
					<input type="hidden" name="borrower" value={who.id} />
					<input type="hidden" name="terms_print" value={(data.termsPrint as string) ?? ''} />
					<input type="hidden" name="back" value={data.back as string} />
				{/snippet}
			</SignForm>
		{/key}
	{/if}
{/if}

<style>
	.terms-note { margin: var(--stack-gap) 0 0; }
</style>
