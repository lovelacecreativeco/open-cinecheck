<script lang="ts">
	import { at } from '$lib/addresses';
	import { page } from '$app/state';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import PaperLink from '$lib/components/PaperLink.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import ChoiceList from '$lib/components/ui/ChoiceList.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import SignedRecord from '../agreement-ui/SignedRecord.svelte';
	import GearTable from '../agreement-ui/GearTable.svelte';
	import type { DocumentTable } from '$lib/plugin-api';
	import SignaturePad from '../agreement-ui/SignaturePad.svelte';
	import { dueBack, whenText } from '$lib/format';
	type Booking = { id: number; borrower: string; status: string };
	type Sig = {
		id: number; version: number; name: string; drawing: string | null; no_draw: number; ticks: number; signed_at: string; return_at: string;
		fingerprint: string; how?: string; reason?: string; table: DocumentTable | null; lines: { name: string; qty: number }[];
		text: { title: string; version: number }; sections: { heading: string; body: string }[]
	};
	type Off = { id: number; signature_id: number | null; kind: 'checkout' | 'return'; staff_name: string; at: string; drawing: string | null; condition: '' | 'ok' | 'issues'; note: string };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const b = $derived(data.booking as Booking | undefined);
	const sigs = $derived((data.signatures ?? []) as Sig[]);
	const offs = $derived((data.signoffs ?? []) as Off[]);
	const answer = $derived(form as { ok?: boolean; kind?: string; message?: string; errors?: Record<string, string> } | null);
	// The form to show: the one asked for in the address, the one a failed post came from, or the only one open.
	const want = $derived((answer?.kind as string) ?? (data.open as string | null) ?? (data.canReturn ? 'return' : data.canCheckout ? 'checkout' : null));
	const kind = $derived(want === 'return' && data.canReturn ? 'return' : want === 'checkout' && data.canCheckout ? 'checkout' : data.canReturn ? 'return' : data.canCheckout ? 'checkout' : null);
	const errors = $derived(answer && !answer.ok ? (answer.errors ?? null) : null);
</script>

{#if data.missing || !b}
	<PageHeader title="Signed checkout agreement" back={{ href: '/admin/bookings', label: 'Bookings' }} />
	<EmptyState>That booking doesn’t exist.</EmptyState>
{:else}
	<PageHeader title="Signed checkout agreement" back={{ href: `/admin/bookings/${b.id}`, label: (data.ref as string | undefined) ?? `Booking #${b.id}` }} subtitle="{b.borrower} • newest first. Signatures and sign-offs are never changed or deleted.">
		{#snippet actions()}
			{#if data.pdf}<PaperLink href="{at(data.pdf as string)}&view=1" label="Print the agreement" /><a class="btn" href={at(data.pdf as string)}>Download the agreement (PDF)</a>{/if}
		{/snippet}
	</PageHeader>
	{#if answer?.ok && answer.message}<Notice tone="ok" focus>{answer.message}</Notice>{/if}
	{#if answer && !answer.ok && answer.message && !answer.errors}<Notice tone="error" focus>{answer.message}</Notice>{/if}

	{#if kind}
		<Card title={kind === 'return' ? 'Sign off the return' : 'Sign off the checkout'} headingId="signoff" class="signoff no-print">
			<p class="muted">
				{kind === 'return'
					? 'Check the gear that came back, then say how it was. Your name and the time go on the signed record.'
					: `${b.borrower} signed. Check it with them, then sign off. Your name and the time go on the signed record.`}
			</p>
			<form method="POST" action="?/signoff" use:enhance={busy} class="signoff-form">
				<input type="hidden" name="booking" value={b.id} />
				<input type="hidden" name="kind" value={kind} />
				<ErrorSummary {errors} labels={{ condition: 'How it came back', note: 'Note', drawing: 'Your signature' }} />
				{#if kind === 'return'}
					<Field legend="How it came back" id="condition" error={errors?.condition}>
						<ChoiceList name="condition" idPrefix="condition" choices={[{ value: 'ok', label: 'Everything came back fine' }, { value: 'issues', label: 'Something was wrong', hint: 'Say what in the note' }]} />
					</Field>
				{/if}
				<Field id="note" label="Note" optional={kind !== 'return'} hint={kind === 'return' ? 'Needed when something was wrong: what, and which piece.' : 'Anything worth keeping with the record.'} error={errors?.note}>
					<textarea id="note" name="note" rows="2" maxlength="600"></textarea>
				</Field>
				<SignaturePad optional label="Your signature (optional)" error={errors?.drawing} />
				<button class="btn primary" type="submit">{kind === 'return' ? 'Sign off the return' : 'Sign off'}</button>
			</form>
		</Card>
	{/if}

	{#if !sigs.length}<EmptyState>Not signed yet.</EmptyState>{/if}
	{#if data.paper}<p class="muted no-print"><a href={at(data.paper as string)}>Print it to sign on paper</a></p>{/if}
	{#each sigs as s, i (s.id)}
		<SignedRecord sig={s}>
			{#snippet badge()}{#if i === 0 && data.current === 'signed'}<StatusBadge status="signed" label="Covers what is on it now" />{:else}<StatusBadge status="stale" label="For an earlier list of gear" />{/if}{/snippet}
			{#snippet extra()}
				{@const what = `${page.data.terms.gear} signed for (${dueBack(s.return_at)})`}
				<p class="label">{what}</p>
				{#if s.table}<GearTable table={s.table} label={what} />
				{:else}<ul class="gear">{#each s.lines as l, j (j)}<li>{l.qty} × {l.name}</li>{/each}</ul>{/if}
				{@const mine = offs.filter((o) => o.signature_id === s.id || (i === 0 && o.kind === 'return'))}
				{#if mine.length}
					<p class="label">Staff sign-off</p>
					<ul class="offs">
						{#each mine as o (o.id)}
							<li>
								<strong>{o.kind === 'return' ? 'Return' : 'Checkout'}</strong>: {o.staff_name}, {whenText(o.at)}
								{#if o.kind === 'return'}• <StatusBadge tone={o.condition === 'ok' ? 'ok' : 'warn'}>{o.condition === 'ok' ? 'Came back fine' : 'Came back with issues'}</StatusBadge>{/if}
								{#if o.note}<br /><span class="muted">{o.note}</span>{/if}
								{#if o.drawing}<img class="counter" src={o.drawing} alt="Countersignature by {o.staff_name}" />{/if}
							</li>
						{/each}
					</ul>
				{/if}
				<p class="print"><span class="label-inline">Fingerprint</span> <code>{s.fingerprint}</code> <span class="muted">(the same on the PDF: any change to the text, the gear, the name or the signature gives another)</span></p>
			{/snippet}
		</SignedRecord>
	{/each}
{/if}

<style>
	.label { font-weight: var(--weight-bold); margin: var(--space-5) 0 var(--space-2); }
	.label-inline { font-weight: var(--weight-bold); }
	.gear, .offs { margin: 0; padding-left: var(--space-6); }
	.offs li + li { margin-top: var(--space-2); }
	.counter { display: block; width: 100%; max-width: 16rem; height: auto; margin-top: var(--space-2); background: var(--photo-bg); border: 1px solid var(--line); border-radius: var(--radius); }
	.print { margin: var(--space-4) 0 0; overflow-wrap: anywhere; }
	.signoff-form { display: grid; gap: var(--space-4); max-width: 40rem; }
	.signoff-form .btn { justify-self: start; }
</style>
