<script lang="ts">
	import Tag from '$lib/components/ui/Tag.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import { lower, takeVerb } from '$lib/terms';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId } from '$lib/more';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import BulkBar from '$lib/components/BulkBar.svelte';
	import TickAll from '$lib/components/TickAll.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	let { data, form } = $props();
	const t = $derived(data.terms);
</script>

<svelte:head><title>{t.borrowers} • {data.program.name}</title></svelte:head>

<PageHeader title={t.borrowers} subtitle="The people who {takeVerb(t)} {lower(data.terms.gear)}. {data.portal ? 'They can sign in with a link emailed to the address on their record.' : 'They don’t sign in.'}">
	{#snippet actions()}<a class="btn" href="/admin/borrowers/new"><Icon name="plus" />Add a {lower(t.borrower)}</a>{/snippet}
</PageHeader>

{#if data.borrowers.length}<BulkBar fields={data.bulk} many="people" {form} />{/if}
<div class="list-panel">
{#key data.q}
	<form method="GET" class="row list-tools" role="search">
		<div class="field"><label for="q">Find a {lower(t.borrower)}</label><input type="search" id="q" name="q" defaultValue={data.q} /></div>
		<div class="field"><button class="btn quiet"><Icon name="search" />Search</button></div>
	</form>
{/key}
{#if data.reset}
	<Notice tone="warn" title="Student IDs were cleared">
		The key that scrambles student IDs was changed on the server, so the {data.reset.n} on file no longer matched anyone and were
		cleared. (Whoever runs the server knows it as SECRET_KEY.) Import the class rosters again, with their Student ID column, and everyone gets theirs back.
		{#if data.isAdmin}<form method="POST" action="?/resetSeen"><button class="btn quiet small">Done, hide this</button></form>{/if}
	</Notice>
{/if}
{#if data.ids}
	<form method="POST" action="?/findId" class="row list-tools">
		<div class="field">
			<label for="sid">Find by student ID</label>
			<input id="sid" name="student_id" maxlength="200" autocomplete="off" spellcheck="false" aria-invalid={form?.findId ? 'true' : undefined} aria-describedby={form?.findId ? 'sid-error' : undefined} />
			{#if form?.findId}<p class="error-text" id="sid-error">{form.findId}</p>{/if}
		</div>
		<div class="field"><button class="btn quiet">Open</button></div>
	</form>
{/if}
<p class="list-count">{data.more.total.toLocaleString('en-US')} {data.more.total === 1 ? lower(t.borrower) : lower(t.borrowers)}</p>
{#if data.borrowers.length}
	<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="table-wrap" role="region" aria-label={t.borrowers} tabindex="0">
		<table class="stack flow">
			<thead><tr><th class="tick"><TickAll form="bulk" what="everyone shown" /></th><th>Name</th><th>{data.groupLabel}</th><th>Email</th>{#each data.cols as c (c.name)}<th class:num={c.money}>{c.label}</th>{/each}<th class="num">Items out</th></tr></thead>
			<tbody>
				{#each data.borrowers as b, n (b.id)}
					<tr id={moreId(n, data.more)}><td class="tick"><label class="tickbox"><input type="checkbox" form="bulk" name="ids" value={b.id} aria-label="Tick {b.name}" /></label></td><td class="lead"><a href="/admin/borrowers/{b.id}">{b.name}</a></td><td class:none={!b.group_name} data-label={data.groupLabel}>{#if b.group_name}<Tag name={b.group_name} />{:else}—{/if}</td><td class:none={!b.email} data-label="Email">{b.email || '—'}</td>{#each data.cols as c (c.name)}<td class:num={c.money} class:none={!data.cells[b.id]?.[c.name]} data-label={c.label}>{data.cells[b.id]?.[c.name] || '—'}</td>{/each}<td class="num" class:none={!Number(b.out)} data-label="Items out">{b.out}</td></tr>
				{/each}
			</tbody>
		</table>
	</div>
	<ShowMore more={data.more} many={lower(t.borrowers)} />
{:else}
	<EmptyState plain title={data.q ? 'No match' : `No ${lower(t.borrowers)} yet`}>
		{data.q ? `Nobody matches “${data.q}”.` : `Add the first one, then make a ${lower(t.booking)} for them.`}
		{#snippet action()}{#if data.q}<a class="btn quiet" href="/admin/borrowers">Show everyone</a>{:else}<a class="btn" href="/admin/borrowers/new"><Icon name="plus" />Add a {lower(t.borrower)}</a>{/if}{/snippet}
	</EmptyState>
{/if}
</div>
