<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import { lower, takeVerb } from '$lib/terms';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import List from '$lib/components/List.svelte';
	import ListTools from '$lib/components/ListTools.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import BulkBar from '$lib/components/BulkBar.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	let { data, form } = $props();
	const t = $derived(data.terms), list = $derived(data.list);
	const some = $derived(!!list.q || list.narrow.some((c) => c.value));
	/** What a class or group is called here, where anybody has one. */
	const groupWord = $derived(list.columns.find((c) => c.key === 'group')?.label);
</script>

<svelte:head><title>{t.borrowers} • {data.program.name}</title></svelte:head>

<PageHeader title={t.borrowers} subtitle="The people who {takeVerb(t)} {lower(data.terms.gear)}. {data.portal ? 'They can sign in with a link emailed to the address on their record.' : 'They don’t sign in.'}">
	{#snippet actions()}<a class="btn" href="/admin/borrowers/new"><Icon name="plus" />Add a {lower(t.borrower)}</a>{/snippet}
</PageHeader>

{#if data.reset}
	<Notice tone="warn" title="Student IDs were cleared">
		The key that scrambles student IDs was changed on the server, so the {data.reset.n} on file no longer matched anyone and were
		cleared. (Whoever runs the server knows it as SECRET_KEY.) Import the class rosters again, with their Student ID column, and everyone gets theirs back.
		{#if data.isAdmin}<form method="POST" action="?/resetSeen"><button class="btn quiet small">Done, hide this</button></form>{/if}
	</Notice>
{/if}
<div class="flat">
	<ListTools name="people" {list} views={[]} find="Find a {lower(t.borrower)}" hint={groupWord ? `Name, ${lower(groupWord)} or email` : 'Name or email'}>
		{#snippet around(tools)}<BulkBar fields={data.bulk} many="people" {form} bar={tools} />{/snippet}
	</ListTools>
	{#if data.ids}
		<form method="POST" action="?/findId" class="by-id">
			<div class="field">
				<label for="sid">Find by student ID</label>
				<input id="sid" name="student_id" maxlength="200" autocomplete="off" spellcheck="false" aria-invalid={form?.findId ? 'true' : undefined} aria-describedby={form?.findId ? 'sid-error' : undefined} />
				{#if form?.findId}<p class="error-text" id="sid-error">{form.findId}</p>{/if}
			</div>
			<div class="field"><button class="btn quiet">Open</button></div>
		</form>
	{/if}
	{#if list.rows.length}
		<List on={list.on} rows={list.rows} sort={list.sort} more={data.more} count="{list.total.toLocaleString('en-US')} {lower(list.total === 1 ? t.borrower : t.borrowers)}" many={lower(t.borrowers)} ticks={{ form: 'bulk', what: 'everyone shown' }} />
	{:else}
		<EmptyState plain title={some ? 'No match' : `No ${lower(t.borrowers)} yet`}>
			{list.q ? `Nobody matches “${list.q}”.` : some ? 'Nobody is like that.' : `Add the first one, then make a ${lower(t.booking)} for them.`}
			{#snippet action()}{#if some}<a class="btn quiet" href="/admin/borrowers">Show everyone</a>{:else}<a class="btn" href="/admin/borrowers/new"><Icon name="plus" />Add a {lower(t.borrower)}</a>{/if}{/snippet}
		</EmptyState>
	{/if}
</div>

<style>
	.by-id { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); padding: var(--space-2) var(--edge); border-bottom: 1px solid var(--line); }
	.by-id .field { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin: 0; }
	.by-id label { margin: 0; }
	.by-id input { width: 14rem; }
</style>
