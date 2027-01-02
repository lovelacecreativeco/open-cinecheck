<script lang="ts">
	// What is on this booking, line by line: how far each is, a piece without a label, another number, and adding more.
	import LongMenu from '$lib/components/LongMenu.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId } from '$lib/more';
	import { lower } from '$lib/terms';
	import { can } from '$lib/permissions';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Icon from '$lib/components/Icon.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import AllowOnce from '$lib/components/AllowOnce.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import { lineCounts } from './counts';
	import type { PageProps } from './$types';
	let { data, form, live, scanNow, left, liveScan = $bindable() }: Pick<PageProps, 'data' | 'form'> & { live: boolean; scanNow: boolean; left: number; liveScan: { ok: boolean; at?: string } | null } = $props();
	const t = $derived(data.terms);
	const word = $derived(t.booking.toLowerCase());
	const { everOut, outCount, lostOn, backWords } = $derived(lineCounts(data));
	const linesShown = $derived(data.lines.filter((l, i) => i < data.linesMore.shown || form?.scan?.hand === l.id));
	const readyAns = $derived((form as { ready?: { ok: boolean; message: string; verdict?: string; hand: number | null } } | null)?.ready ?? null);
	// A change's answer, with the refusals by rule when there were some (Settings → Rules).
	type Refused = Array<{ source: string; message: string; key: string }>;
	type Answer = { ok: boolean; message: string; noEnd?: boolean; at?: string; refused?: Refused; mayAllow?: boolean; what?: string; qty?: number; asked?: string; allow?: boolean; reason?: string };
	const lineAns = $derived((form as { line?: Answer } | null)?.line);
	const addAgain = $derived(lineAns && !lineAns.at && lineAns.refused ? lineAns : null);
	/** Lines with something still to go, and the free pieces each could take without a label. */
	const toHand = $derived(
		(scanNow || (data.getsReady && left > 0)) && can(data.staff, 'checkout')
			? data.lines.filter((l) => data.handable[l.id] && !l.counted && l.qty - outCount(l) - l.back > 0).map((l) => ({ l, free: data.handable[l.id] }))
			: []
	);
	const shelf = $derived(toHand.reduce((n, x) => n + x.free.codes.length + x.free.more, 0));
	const handAt = $derived(form?.scan?.hand ?? readyAns?.hand ?? undefined);
</script>

<Card title="On this {word}" headingId="lines-h" icon="gear" area="resources">
	{#if data.lines.length}
		<ul class="lines">
			{#each linesShown as l, i (l.id)}
				<li id={moreId(i, data.linesMore)}>
					{#if l.picture}<img class="line-thumb" src={l.picture.src} alt="" width="48" height="36" loading="lazy" decoding="async" />{/if}
					<b>{l.qty} × {l.name}</b>{#if l.kit}{' '}<span class="muted">(kit)</span>{/if}
					<span class="line-state">
						{#if !live}
							<!-- A closed checkout says what happened to each line, not "0 of 1 out". -->
							{@const went = everOut(l)}
							{#if went === 0}<span class="muted">Never went out</span>{:else if went < l.qty}<span class="muted">{went} of {l.qty} went out{lostOn(l) ? `: ${backWords(l)}` : ' and came back'}</span>{:else}<span class="muted">{lostOn(l) ? backWords(l) : 'Back'}</span>{/if}
						{:else if outCount(l) + l.back >= l.qty && outCount(l) && !lostOn(l)}<StatusBadge tone="ok">All out</StatusBadge>{#if l.back}<span class="muted">{' '}• {backWords(l)}</span>{/if}{:else}<span class="muted">{outCount(l)} of {l.qty} out{#if l.back}, {backWords(l)}{/if}</span>{/if}
					</span>
					<!-- What a press below answered, on its line (it stays when that press sent the line's last piece out). -->
					{#if form?.scan && form.scan.hand === l.id}
						<Notice tone={form.scan.ok ? 'ok' : form.scan.held ? 'warn' : 'error'} focus title={form.scan.verdict} class="hand-said">
							<p>{form.scan.message}</p>
							{#if !form.scan.ok && form.scan.action}<p><a class="btn small" href={form.scan.action.href}>{form.scan.action.label}</a></p>{/if}
						</Notice>
					{/if}
				</li>
			{/each}
		</ul>
		<ShowMore more={data.linesMore} many="lines" />
	{:else}<EmptyState inline>Nothing is booked on this {word} yet.</EmptyState>{/if}
	{#if toHand.length}
		<!-- No label to scan (not printed yet, or torn): the free pieces of every line, each handed over with one press,
		     through the same scan as a label (every check and plugin hook). Said once for the tray; scanning stays the fast way. -->
		<details class="hand" open={handAt !== undefined || undefined}>
			<summary>No label to scan? {data.getsReady ? 'Set one aside' : 'Hand one over'}{shelf ? ` (${shelf} on the shelf)` : ''}</summary>
			<p class="hint">Each press {data.getsReady ? 'sets one aside' : 'checks one out'} as if its label was scanned. Match the code (or serial) to the piece {data.getsReady ? 'in your hand' : 'you hand over'}.</p>
			{#each toHand as x (x.l.id)}
				{#if data.lines.length > 1}<h3>{x.l.name}</h3>{/if}
				{#if x.free.codes.length}
					<ul class="hand-list">
						{#each x.free.codes as c (c.code)}
							<li>
								<form method="POST" action={data.getsReady ? '?/ready&ready=1' : '?/scan'} use:enhance={(e) => { liveScan = null; return busy(e); }}>
									<input type="hidden" name="code" value={c.code} />
									<input type="hidden" name="hand" value={x.l.id} />
									<button class="btn quiet small" aria-label="{data.getsReady ? 'Set aside' : 'Hand over'} {c.code}, {x.l.name}"><Icon name="checkout" /><span class="code">{c.code}</span></button>
									{#if c.note}<span class="muted">{c.note}</span>{/if}
								</form>
							</li>
						{/each}
					</ul>
					{#if x.free.more}<p class="hint">And {x.free.more} more: type one’s code in the scan box.</p>{/if}
				{:else}<p class="muted">None is free now: each one is out, in a kit, or not in service.</p>{/if}
			{/each}
		</details>
	{/if}
	{#if live && data.lines.length && can(data.staff, 'bookings')}
		<!-- Every line's number in one form, down to what has gone out on it: one place to press, and one Save. -->
		<details class="change" open={(!!form?.line && !!form.line.at) || undefined}>
			<summary>Change the numbers</summary>
			{#if form?.line?.at}<Notice tone={form.line.ok ? 'ok' : 'error'} focus>{form.line.message}</Notice>{/if}
			<form method="POST" action="?/numbers" use:enhance={busy}>
				<div class="numbers">
					{#each data.lines as l (l.id)}
						{@const asked = lineAns?.at === l.key && !lineAns.ok && lineAns.qty != null}
						<label for="set-{l.id}"><span class="sr-only">How many of</span>{' '}{l.name}</label>
						<input type="number" id="set-{l.id}" name="qty_{l.key}" min={outCount(l) + l.back} defaultValue={asked ? lineAns!.qty : l.qty} aria-invalid={asked ? 'true' : undefined} />
					{/each}
				</div>
				{#if lineAns?.at && lineAns.refused}<AllowOnce id="set" refused={lineAns.refused} mayAllow={!!lineAns.mayAllow} allow={lineAns.allow} reason={lineAns.reason} button="Save it anyway" />{:else}<button class="btn quiet">Save</button>{/if}
			</form>
		</details>
	{/if}
	{#if live && data.addable.length}
		<details class="add" open={(!!form?.line && !form.line.at) || undefined}>
			<summary>Add {lower(t.gear)} to this {word}</summary>
			{#if form?.line && !form.line.at}<Notice tone={form.line.ok ? 'ok' : 'error'} focus>{form.line.message}</Notice>{/if}
			<form method="POST" action="?/line" use:enhance={busy}>
				<Field id="what" label="What">
					{#snippet control(a)}
						<LongMenu id="what" name="what" what={lower(t.gear)} value={addAgain?.what} attrs={a} groups={[{ options: data.addable.map((x) => ({ value: x.key, label: `${x.name} (${x.free} free)` })) }]} />
					{/snippet}
				</Field>
				<div class="row">
					<Field id="qty" label="How many more">{#snippet control(a)}<input type="number" name="qty" min="1" defaultValue={addAgain ? String(Math.max(1, Number(addAgain.qty) || 1)) : '1'} {...a} />{/snippet}</Field>
					{#if !addAgain?.refused}<button class="btn quiet">Add</button>{/if}
				</div>
				{#if addAgain?.refused}<AllowOnce id="add" refused={addAgain.refused} mayAllow={!!addAgain.mayAllow} allow={addAgain.allow} reason={addAgain.reason} button="Add it anyway" />{/if}
			</form>
		</details>
	{/if}
</Card>

<style>
	.line-thumb { float: left; width: 3rem; height: 2.25rem; object-fit: contain; background: var(--pic-bg); margin: 0 var(--space-3) var(--space-1) 0; border-radius: var(--radius-xs); border: 1px solid var(--line); }
	.lines { list-style: none; margin: 0; padding: 0; }
	.lines > li { padding: var(--space-3) 0; border-bottom: 1px solid var(--line); }
	.lines > li:first-child { padding-top: 0; }
	.lines > li:last-child { border-bottom: 0; padding-bottom: 0; }
	.line-state { display: block; margin-top: var(--space-1); }
	.add { border-top: 1px solid var(--line); padding-top: var(--space-1); margin-top: var(--space-1); }
	.change { margin-top: var(--space-1); padding-top: var(--space-1); border-top: 1px solid var(--line); }
	.numbers { display: grid; grid-template-columns: minmax(0, 1fr) 5.5rem; gap: var(--space-2) var(--space-3); align-items: center; margin-bottom: var(--submit-gap); }
	.numbers label { margin: 0; font-weight: var(--weight-regular); overflow-wrap: anywhere; }
	.hand { margin-top: var(--space-2); padding-top: var(--space-1); border-top: 1px solid var(--line); }
	.hand h3 { margin: var(--space-3) 0 0; font-size: var(--text-body); }
	.hand-list { list-style: none; margin: var(--space-2) 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.hand-list form { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-2); }
</style>
