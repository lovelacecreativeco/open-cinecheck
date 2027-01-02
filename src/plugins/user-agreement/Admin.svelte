<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId, type More } from '$lib/more';
	import Tabs from '$lib/components/ui/Tabs.svelte';
	import TextEditor from '../agreement-ui/TextEditor.svelte';
	import { whenText } from '$lib/format';
	import { periodWords } from './words';
	type Period = { key: string; from: string | null; to: string | null };
	type Person = { id: number; name: string; group_name: string; how: string | null; signed_at: string | null };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const people = $derived((data.people ?? []) as Person[]);
	const counts = $derived(data.counts as { signed: number; todo: number; all: number });
	const show = $derived(data.show as string);
	const q = $derived(data.q as string);
	const answer = $derived(form as { ok?: boolean; message?: string; paperFor?: number; errors?: Record<string, string> } | null);
	const isPaper = $derived(!!answer && ('paperFor' in answer || /paper|already signed/.test(answer.message ?? '')));
	const href = (s: string) => `?show=${s}${q ? `&q=${encodeURIComponent(q)}` : ''}`;
</script>

<PageHeader title="User agreement" subtitle="Each {data.person ?? 'borrower'} signs once per period before anything goes out. {periodWords(data.period as Period)}" />

{#if isPaper && answer?.message}<Notice tone={answer.ok ? 'ok' : 'error'} focus>{answer.message}</Notice>{/if}

<Card title="Who has signed" headingId="who-h">
	<Tabs variant="chips" label="Show" tabs={[{ href: href('todo'), label: 'Not signed', count: counts.todo, current: show === 'todo' }, { href: href('signed'), label: 'Signed', count: counts.signed, current: show === 'signed' }, { href: href('all'), label: 'Everyone', count: counts.all, current: show === 'all' }]} />
	{#key q}
		<form method="GET" class="find">
			<input type="hidden" name="show" value={show} />
			<Field id="q" label="Find someone">{#snippet control(a)}<input type="search" name="q" defaultValue={q} autocomplete="off" {...a} />{/snippet}</Field>
			<button class="btn quiet">Find</button>
		</form>
	{/key}
	{#if people.length}
		<ul class="people">
			{#each people as p, i (p.id)}
				<li id={moreId(i, data.more as More)}>
					<span class="who"><a href="/admin/borrowers/{p.id}">{p.name}</a>{#if p.group_name}{' '}<span class="muted">{p.group_name}</span>{/if}</span>
					{#if p.how}
						<StatusBadge status={p.how === 'paper' ? 'paper' : 'signed'} label={p.how === 'paper' ? 'On paper' : 'Signed'} />
						<span class="muted">{whenText(p.signed_at!)}</span>
						<a href="/admin/p/user-agreement/record?borrower={p.id}">See it</a>
					{:else}
						{#if show !== 'todo'}<StatusBadge status="unsigned" label="Not signed" />{/if}
						<a class="btn quiet small" href="/admin/p/user-agreement/sign?borrower={p.id}&back=/p/user-agreement">Sign now<span class="visually-hidden">: {p.name}</span></a>
						<details class="paper" open={(answer?.paperFor === p.id && !answer.ok) || undefined}>
							<summary>Signed on paper</summary>
							<form method="POST" action="?/paper" use:enhance={busy}>
								<input type="hidden" name="borrower" value={p.id} />
								<Field id="reason-{p.id}" label="Where the paper copy is" hint="So someone can find it later. Any staff member can record this; the activity log keeps who did." error={answer?.paperFor === p.id ? answer.errors?.reason : null}>
									{#snippet control(a)}<input type="text" name="reason" required minlength="3" maxlength="200" {...a} />{/snippet}
								</Field>
								<button class="btn quiet small">Record it</button>
							</form>
						</details>
					{/if}
				</li>
			{/each}
		</ul>
		<ShowMore more={data.more as More} many="people" />
	{:else}<EmptyState inline>{q ? `Nobody matches “${q}”.` : show === 'todo' ? 'Everyone has signed for this period.' : 'Nobody here yet.'}</EmptyState>{/if}
</Card>

<TextEditor text={data.text as never} sections={data.sections as never} form={isPaper ? null : (form as never)} />

<style>
	.find { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-3); margin: var(--space-4) 0; }
	.find :global(.field) { margin-bottom: 0; flex: 0 1 24rem; }
	.people { list-style: none; margin: 0; padding: 0; }
	.people li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); padding: var(--space-3) 0; border-bottom: 1px solid var(--line); }
	.people li:last-child { border-bottom: 0; }
	.who { flex: 1 1 12rem; }
	.paper[open] { flex-basis: 100%; }
	@media (max-width: 40rem) {
		.find { display: grid; grid-template-columns: minmax(0, 1fr) auto; }
		.who { flex-basis: 100%; }
		.who a { display: inline-flex; align-items: center; min-height: var(--target); }
		.people li { padding: 0 0 var(--space-2); row-gap: 0; }
	}
</style>
