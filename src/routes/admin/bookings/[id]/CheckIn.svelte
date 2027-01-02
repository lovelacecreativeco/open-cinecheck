<script lang="ts">
	// Checking in: the scan box, a whole kit at once, an earlier return time, and gear dropped off.
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import ScanBox from '$lib/components/ScanBox.svelte';
	import EarlierReturn from '$lib/components/EarlierReturn.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import type { PageProps } from './$types';
	let { data, form, late, openCount, scanNow, outFirst, besideIn, liveIn = $bindable() }: Pick<PageProps, 'data' | 'form'> & { late: string; openCount: number; scanNow: boolean; outFirst: boolean; besideIn: PageProps['data']['pluginLinks']; liveIn: { ok: boolean; message?: string } | null } = $props();
	// A kit's label scanned back links to #whole-kit: the line there opens too.
	let wholeKit: HTMLDetailsElement | undefined = $state();
	$effect(() => {
		const open = () => { if (location.hash === '#whole-kit' && wholeKit) wholeKit.open = true; };
		open();
		addEventListener('hashchange', open);
		return () => removeEventListener('hashchange', open);
	});
	const b = $derived(data.booking);
</script>

{#if openCount}
	{#snippet inBox()}<EarlierReturn view={data.earlier} part="on" to="/admin/bookings/{b.id}#checkin" /><ScanBox action="?/checkin{late}" countAction="?/countBack{late}" id="incode" label="Scan an item coming back" button="Check in" result={form?.scanIn} onanswer={(a) => (liveIn = a as { ok: boolean; message?: string })} quiet={outFirst} focus={!outFirst && !form?.scan && !data.build} />
		{#if besideIn.length}<ul class="plugin-links beside">{#each besideIn as l, i (l.plugin + l.href + i)}<li><a class="btn quiet" href={l.href}>{l.label}</a></li>{/each}</ul>{/if}
		{#if data.kitsOut.length}
			<details bind:this={wholeKit} class="whole-kit" id="whole-kit" open={(form?.kitBack && !form.kitBack.ok) || undefined}>
				<summary>Can’t scan what’s in a kit?</summary>
				<form method="POST" action="?/kitBack{late}" use:enhance={busy}>
					<p class="hint">Checks in everything of the kit that is still out, together. Scanning each item stays the sure way: it finds the piece that isn’t there.</p>
					<div class="row">
						<Field id="wk-kit" label="Kit">{#snippet control(a)}<select name="kit" {...a}>{#each data.kitsOut as k (k.id)}<option value={k.id}>{k.name} ({k.n} out)</option>{/each}</select>{/snippet}</Field>
						<Field id="wk-why" label="Why it isn’t scanned">{#snippet control(a)}<select name="reason" required {...a}><option value="">Choose…</option>{#each data.kitReasons as r (r.key)}<option value={r.key}>{r.label}</option>{/each}</select>{/snippet}</Field>
					</div>
					<button class="btn quiet">Check the whole kit in</button>
				</form>
			</details>
		{/if}
		<EarlierReturn view={data.earlier} part="form" to="/admin/bookings/{b.id}#checkin" />
		{#if !b.dropped_at}<form class="dropped" method="POST" action="?/dropped" use:enhance={busy}><button class="btn quiet">It’s here, no time to scan it</button> <span class="muted">Stops it being late from now.</span></form>{/if}{/snippet}
	<!-- One scan box at a time: while gear is still to go out, checking in is a line to open. -->
	{#if outFirst && scanNow}
		<Fold title="Check in" note="{openCount} out" id="checkin" open={!!form?.scanIn || !!liveIn || !!form?.kitBack || !!data.earlier?.on || !!data.earlier?.problem}>{@render inBox()}</Fold>
	{:else}
		<Card title="Check in" headingId="in-h" icon="checkin" area="operations" weight={scanNow ? 'normal' : 'main'}>{@render inBox()}</Card>
	{/if}
{/if}

<style>
	.plugin-links.beside { margin-top: var(--space-3); }
	.plugin-links { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2); }
</style>
