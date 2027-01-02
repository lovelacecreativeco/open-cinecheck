<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import { lower } from '$lib/terms';
	import { dayText, whenText } from '$lib/format';
	import { moreId } from '$lib/more';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	let { data, form } = $props();
	const t = $derived(data.terms), w = $derived(data.would);
	const n = (x: number, one: string, many = `${one}s`) => `${x.toLocaleString('en-US')} ${x === 1 ? one : many}`;
	const span = (kind: string, x: number) => (!x ? 'For good' : kind === 'emails' ? (x === 365 ? '1 year' : `${x} days`) : `${x / 12} ${x === 12 ? 'year' : 'years'}`);
	const kinds = $derived([
		{ key: 'emails' as const, label: 'Emails that were sent', hint: 'Who was emailed, the subject and whether it went.' },
		{ key: 'activity' as const, label: 'Activity', hint: 'Who did what, and when. Clears the oldest lines.' },
		{ key: 'people' as const, label: `Details of ${lower(t.borrowers)} who stopped coming`, hint: `Counted from the last time they had a ${lower(t.booking)}. Never while something is open.` }
	]);
	const now = $derived(kinds.filter((k) => data.rules[k.key]));
	const starts = $derived(data.rules.from && new Date(data.rules.from) > new Date() ? data.rules.from : null);
</script>

<svelte:head><title>What is kept • Settings • {data.program.name}</title></svelte:head>

<PageHeader title="What is kept" crumbs={[{ href: '/admin/settings', label: 'Settings' }]} subtitle="Everything stays until you say otherwise here." />

{#if form?.saved}
	<Notice tone="ok" focus title="Saved.">
		{#if starts}<p>The first old records go on the night of {dayText(starts)}. Change it here before then and nothing is lost.</p>
		{:else if !now.length}<p>Everything is kept.</p>{/if}
	</Notice>
{:else if form?.message}<Notice tone="error" focus>{form.message}</Notice>{/if}

{#if w && data.asked && !form?.saved}
	<Card title="If you save this" headingId="would-h">
		<ul class="go">
			{#each kinds as k (k.key)}
				<li>
					<span>{k.label}</span>
					<span><b>{span(k.key, data.asked[k.key])}</b>{#if data.asked[k.key]}<span class="muted">{' '}• {k.key === 'emails' ? (w.emails ? `${n(w.emails, 'email')} would go now` : 'nothing that old yet') : k.key === 'activity' ? (w.activity ? `${n(w.activity, 'line')} would go now` : 'nothing that old yet') : w.morePeople.total ? `${n(w.morePeople.total, 'person', 'people')} would go now` : 'nobody that long ago yet'}</span>{/if}</span>
				</li>
			{/each}
		</ul>
		{#if w.people.length}
			<h3>Whose details would go</h3>
			<ul class="plain">
				{#each w.people as p, i (p.id)}<li id={moreId(i, w.morePeople)}><a href="/admin/borrowers/{p.id}">{p.name}</a> <span class="muted">{p.group_name ? `${p.group_name} • ` : ''}last here {dayText(p.last)}</span></li>{/each}
			</ul>
			<ShowMore more={w.morePeople} many="people" />
			<p class="muted">Name, email, phone, notes and student ID go, and so do the emails they got. Their {lower(t.bookings)} stay under “Removed person”, so counts and each item’s history stay true.</p>
		{/if}
		{#if w.kept.length}
			<h3>Who stays for now</h3>
			<ul class="plain">
				{#each w.kept as p, i (p.id)}<li id={moreId(i, w.moreKept)}><a href="/admin/borrowers/{p.id}">{p.name}</a> <span class="muted">{p.why}</span></li>{/each}
			</ul>
			<ShowMore more={w.moreKept} many="people" />
		{/if}
		<form method="POST" action="?/save" use:enhance={busy} class="save">
			{#each kinds as k (k.key)}<input type="hidden" name={k.key} value={data.asked[k.key]} />{/each}
			{#if w.sooner}
				<p>Nothing goes for {data.wait} days, so there is time to change your mind. After that it runs every night, and what went can’t be brought back except from a backup.</p>
				<label class="choice" for="sure-keep"><input type="checkbox" id="sure-keep" name="sure" value="yes" required /> Yes, remove what is older than this.</label>
			{:else}<p>Nothing more goes than does now.</p>{/if}
			<div class="actions"><button class="btn">Save</button> <a class="btn quiet" href="/admin/settings/keep">Leave it as it is</a></div>
		</form>
	</Card>
{:else}
	<Card title="How long" headingId="long-h">
		<!-- A plain question to the address: choosing changes nothing, it shows what would go. -->
		<form method="GET" class="rows">
			<input type="hidden" name="look" value="1" />
			{#each kinds as k (k.key)}
				<div class="field">
					<label for="keep-{k.key}">{k.label}</label>
					<select id="keep-{k.key}" name={k.key} aria-describedby="keep-{k.key}-hint">
						{#each [0, ...data.choices[k.key]] as c (c)}<option value={c} selected={c === data.rules[k.key]}>{span(k.key, c)}</option>{/each}
					</select>
					<p class="hint" id="keep-{k.key}-hint">{k.hint}</p>
				</div>
			{/each}
			<button class="btn">See what would go</button>
		</form>
		<p class="muted when">{#if starts}The first old records go on the night of {dayText(starts)}.{:else if data.last}Last looked {whenText(data.last.at)}: {data.last.emails + data.last.activity + data.last.people ? `${n(data.last.emails, 'email')}, ${n(data.last.activity, 'line')} of activity and the details of ${n(data.last.people, 'person', 'people')} went.` : 'nothing was old enough.'}{:else if !now.length}Nothing is removed by itself now.{:else}It runs tonight.{/if}</p>
	</Card>
	<Card title="What always stays" headingId="stays-h">
		<ul>
			<li>Every {lower(t.booking)} and what each item went through, without the name.</li>
			<li>Signed agreements, contracts and issued invoices, as they were signed. The law often asks for them for years.</li>
			<li>Anyone with something open: gear out, money owed, a hold.</li>
			<li>Backups you made before. An old backup still has everything.</li>
		</ul>
		<p>To take one person’s details off now, open them under <a href="/admin/borrowers">{t.borrowers}</a> and choose <b>Remove their details</b>.</p>
	</Card>
{/if}

<style>
	.go { list-style: none; padding: 0; margin: 0 0 var(--space-4); }
	.go li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--space-1) var(--space-4); padding-block: var(--space-2); border-block-end: 1px solid var(--line); }
	.save { display: grid; gap: var(--space-3); margin-block-start: var(--space-4); }
	.save p { margin: 0; }
	.when { margin-block: var(--space-4) 0; }
	.actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
</style>
