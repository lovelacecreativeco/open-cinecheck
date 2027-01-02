<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import BorrowerForm from '$lib/components/BorrowerForm.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import { lower } from '$lib/terms';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	let { data, form } = $props();
	const t = $derived(data.terms);
</script>

<svelte:head><title>Add a {lower(t.borrower)} • {data.program.name}</title></svelte:head>

<PageHeader title="Add a {lower(t.borrower)}" crumbs={[{ href: '/admin/borrowers', label: t.borrowers }]} subtitle={data.portal ? `They can sign in with a link emailed to their address. Staff can make a ${lower(t.booking)} for them too.` : `They don’t sign in. Staff make every ${lower(t.booking)} for them.`} />
<ErrorSummary errors={form?.errors} labels={{ name: 'Name', email: 'Email' }} />
<form method="POST" use:enhance={busy} class="card">
	<BorrowerForm values={form?.values ?? {}} errors={form?.errors ?? {}} />
	<div class="actions">
		<button class="btn">Add</button>
		<button class="btn quiet" formaction="?then=book">Add and make a {lower(t.booking)}</button>
	</div>
</form>
