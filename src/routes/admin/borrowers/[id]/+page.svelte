<script lang="ts">
	import DeleteRecord from '$lib/components/DeleteRecord.svelte';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import BorrowerForm from '$lib/components/BorrowerForm.svelte';
	import RecordParts from '$lib/components/RecordParts.svelte';
	import RecordFields from '$lib/components/RecordFields.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import NoticeList from '$lib/components/NoticeList.svelte';
	import AlsoLinks from '$lib/components/AlsoLinks.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import FactGrid from '$lib/components/ui/FactGrid.svelte';
	import { dayText, spanText, whenText } from '$lib/format';
	import Fold from '$lib/components/ui/Fold.svelte';
	import { can } from '$lib/permissions';
	import { groupLabel, lower } from '$lib/terms';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import SentEmails from '$lib/components/SentEmails.svelte';
	import { moreId } from '$lib/more';
	let { data, form } = $props();
	const t = $derived(data.terms);
	const b = $derived(data.borrower);
</script>

<svelte:head><title>{b.name} • {data.program.name}</title></svelte:head>

<PageHeader title={b.name} crumbs={[{ href: '/admin/borrowers', label: t.borrowers }]} subtitle={b.group_name || undefined}>
	{#snippet actions()}{#if !b.forgotten_at}<a class="btn" href="/admin/bookings/new?borrower={b.id}">New {lower(t.booking)}</a>{/if}{/snippet}
</PageHeader>
{#if b.forgotten_at}<Notice tone="info" focus={!!(form as { forgotten?: boolean } | null)?.forgotten}>Their details were taken off on {dayText(b.forgotten_at)}. What they had stays below, for the history.</Notice>{/if}
<FactGrid facts={b.forgotten_at ? [{ label: t.bookings, value: data.more.total }] : [
	{ label: data.groupField?.label ?? groupLabel(t), value: b.group_name || null },
	{ label: 'Email', value: b.email || null },
	{ label: 'Phone', value: b.phone || null },
	...(data.studentId ? [{ label: 'Student ID', value: data.studentId.shown || null }] : []),
	{ label: t.bookings, value: data.more.total },
	{ label: 'Out now', value: data.outNow },
	...data.fields.filter((f) => f.shown).map((f) => ({ label: f.label, value: f.shown }))
]} />
{#if data.created}<Notice tone="ok" focus>Added.</Notice>{/if}
{#if form?.saved}<Notice tone="ok" focus>Saved.</Notice>{/if}
{#if data.merged && !form}<Notice tone="ok" focus>Merged. Everything of both records is here now.</Notice>{/if}
{#if data.back}
	<Notice tone="warn">
		<p><strong>{data.back.spam ? 'They marked our last email as spam.' : 'The last email to this address came back.'}</strong> {data.back.spam ? 'The service may not send them another. Ask how they want to hear from you.' : `It was sent ${whenText(data.back.at)}. Ask them for the right address.`}{#if data.back.why}{' '}<span class="muted">({data.back.why})</span>{/if}</p>
	</Notice>
{/if}
<NoticeList title="Needs a look" notices={data.notices} />

<Card title={t.bookings} headingId="bk-h" icon="bookings" area="operations">
	{#if data.bookings.length}
		<ul class="plain">
			{#each data.bookings as k, n (k.id)}
				<li id={moreId(n, data.more)}><a class="mono" href="/admin/bookings/{k.id}">#{k.id}</a> <StatusBadge status={k.status} /> <span class="muted">{spanText(k.pickup_at, k.return_at)}{k.out ? ` • ${k.out} out` : ''}</span></li>
			{/each}
		</ul>
		<ShowMore more={data.more} many={lower(t.bookings)} />
	{:else}<EmptyState inline>None yet.</EmptyState>{/if}
</Card>

{#if data.emails.rows.length}
	<Card title="Emails" headingId="emails-h" icon="mail" area="communication">
		<SentEmails emails={data.emails.rows} to={false} />
		<ShowMore more={data.emails.more} many="emails" />
	</Card>
{/if}

{#if !b.forgotten_at}
<RecordParts parts={data.parts} {form} />
<Card title="Details" headingId="ed-h" icon="people" area="operations">
	<ErrorSummary errors={form?.errors} labels={{ name: 'Name', email: 'Email' }} />
	<form method="POST" action="?/save" use:enhance={busy} data-keep class="rows">
		<BorrowerForm values={form?.values ?? b} errors={form?.errors ?? {}} />
		<RecordFields fields={data.fields} errors={(form?.errors ?? {}) as Record<string, string>} values={(form as { typed?: Record<string, string> } | null)?.typed ?? {}} />
		<button class="btn quiet">Save</button>
	</form>
</Card>

{#if data.studentId}
	<Card title="Student ID" headingId="sid-h">
		<p class="muted">Kept scrambled: staff see only the end of it. Find {b.name} by typing or scanning it on the {t.borrowers} page.</p>
		{#if data.studentId.problem}<Notice tone="warn">{data.studentId.problem}</Notice>{/if}
		{#if (form as { idSaved?: string } | null)?.idSaved}<Notice tone="ok" focus>{(form as { idSaved?: string }).idSaved}</Notice>{/if}
		{#if (form as { idError?: string } | null)?.idError}<Notice tone="error" focus>{(form as { idError?: string }).idError}</Notice>{/if}
		<form method="POST" action="?/studentId" use:enhance={busy}>
			<div class="field">
				<label for="student_id">{data.studentId.shown ? 'Replace it' : 'Student ID'}</label>
				<input id="student_id" name="student_id" autocomplete="off" spellcheck="false" maxlength="40" aria-describedby="sid-hint" />
				<p class="hint" id="sid-hint">Letters and digits, as your school’s system gives it.{data.studentId.shown ? ` Now: ${data.studentId.shown}.` : ''}</p>
			</div>
			{#if data.studentId.shown}<label class="check"><input type="checkbox" name="clear" value="yes" /> Remove it</label>{/if}
			<button class="btn quiet">Save the student ID</button>
		</form>
	</Card>
{/if}

<AlsoLinks links={[...data.links, ...(can(data.staff, 'settings') ? [{ label: 'Is this person here twice? Merge the two', href: `/admin/borrowers/${b.id}/merge` }] : [])]} />

<DeleteRecord what="this person" can={data.more.total === 0} why="They have bookings, so they stay for the history." error={(form as { deleteError?: string } | null)?.deleteError} />

{#if data.stays}
	{@const wrong = (form as { forgetError?: string } | null)?.forgetError}
	<Fold title="Remove their details" id="forget" tone="danger" note={data.stays.length ? 'Not yet' : 'Can’t be undone'} open={!!wrong}>
		{#if wrong}<Notice tone="error" focus>{wrong}</Notice>{/if}
		{#if data.stays.length}
			<p>For someone who asks to be forgotten. First settle what is open:</p>
			<ul>{#each data.stays as w (w)}<li>{w}</li>{/each}</ul>
		{:else}
			<p>For someone who asks to be forgotten. Their name, email, phone, notes and student ID go, and so do the emails they got. Their {lower(t.bookings)} stay under “Removed person”. Signed papers and issued invoices stay as they were signed.</p>
			<form method="POST" action="?/forget" use:enhance={busy}>
				<label class="choice" for="sure-forget"><input type="checkbox" id="sure-forget" name="sure" value="yes" required /> Yes, take their details off. This can’t be undone.</label>
				<button class="btn quiet danger">Remove their details</button>
			</form>
		{/if}
	</Fold>
{/if}
{/if}
