<script lang="ts">
	// Certificates of insurance, and sending a new one.
	import FormName from '$lib/components/FormName.svelte';
	import Field from './Field.svelte';
	import Answer from './Answer.svelte';
	import PictureInput from '$lib/components/PictureInput.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import { described } from '$lib/text';
	import { formAnswer } from '$lib/form-answer';
	import type { PortalAnswer, PortalData } from '../index.ts';
	let { d, form }: { d: Extract<PortalData, { tab: 'insurance' }>; form: PortalAnswer } = $props();
	const { errs } = formAnswer(() => form);
	const CERT_LABELS: Record<string, string> = { insurer: 'Insurance company', policy: 'Policy number', coverage: 'Equipment coverage', expires: 'Expires on', certificate: 'The certificate' };
</script>

<section aria-labelledby="certs-h">
	<h2 id="certs-h">Your certificates <span class="count">({d.certs.length})</span></h2>
	{#if d.certs.length}
		<ul class="list">
			{#each d.certs as c (c.id)}
				<li class="card">
					<div class="row-head">
						<h3>{c.insurer}</h3>
						<StatusBadge tone={c.tone}>{c.status}</StatusBadge>
					</div>
					<p>Policy {c.policy}. Covers {c.coverage}. {c.status === 'Expired' ? 'Expired' : 'Expires'} {c.expires}.{#if c.company}{' '}Held by {c.company}.{/if}</p>
					{#if c.file}<p><a class="btn quiet" href={c.file}>See the certificate{' '}<span class="visually-hidden">from {c.insurer}</span></a></p>{/if}
				</li>
			{/each}
		</ul>
	{:else}<p class="muted">We have no certificate of insurance for you.</p>{/if}
</section>
<section aria-labelledby="renew-h" class="card">
	<h2 id="renew-h">Upload a new certificate</h2>
	<p class="hint">When yours is renewed, upload the new one here. We check it before your next rental.</p>
	<ErrorSummary errors={errs('cert')} labels={CERT_LABELS} />
	<Answer {form} of="cert" />
	<form method="POST" action="?/act" enctype="multipart/form-data" novalidate>
		<FormName action="cert" of="cert" />
		<Field {form} of="cert" name="insurer" label="Insurance company" type="text" required />
		<Field {form} of="cert" name="policy" label="Policy number" type="text" required />
		<Field {form} of="cert" name="coverage" label="Equipment coverage" type="text" hint="The amount it covers for rented equipment, like 250,000.00." required />
		<Field {form} of="cert" name="expires" label="Expires on" type="date" required />
		<div class="field">
			<label for="certificate">The certificate</label>
			<p class="hint" id="certificate-hint">A PDF, JPEG or PNG, up to 5 MB.{#if form?._form === 'cert' && !form.ok}{' '}Choose the file again: files aren’t kept after a form is sent back.{/if}</p>
			<PictureInput id="certificate" name="certificate" accept="application/pdf,image/jpeg,image/png" required aria-invalid={errs('cert')?.certificate ? 'true' : undefined} aria-describedby={described('certificate-hint', errs('cert')?.certificate && 'certificate-error')} />
			{#if errs('cert')?.certificate}<p class="error-text" id="certificate-error">{errs('cert')?.certificate}</p>{/if}
		</div>
		<button class="btn primary">Upload the certificate</button>
	</form>
</section>
