<script lang="ts">
	// Changing when it is picked up and when it is due back.
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import AllowOnce from '$lib/components/AllowOnce.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import { dayText, whenText } from '$lib/format';
	import { isNoEnd } from '$lib/no-end';
	import type { PageProps } from './$types';
	let { data, form, live }: Pick<PageProps, 'data' | 'form'> & { live: boolean } = $props();
	const t = $derived(data.terms);
	const b = $derived(data.booking);
	const word = $derived(t.booking.toLowerCase());
	// A change's answer, with the refusals by rule when there were some (Settings → Rules).
	type Refused = Array<{ source: string; message: string; key: string }>;
	type Answer = { ok: boolean; message: string; noEnd?: boolean; at?: string; refused?: Refused; mayAllow?: boolean; what?: string; qty?: number; asked?: string; allow?: boolean; reason?: string };
	const dueAns = $derived((form as { due?: Answer } | null)?.due);
</script>

{#if b.status === 'reserved' && !data.waiting}
	<Fold title="Change the pickup time" note={dayText(b.pickup_at)} open={!!form?.moved && !form.moved.ok} id="pickup-at">
		{#key b.pickup_at}
			<form method="POST" action="?/pickupAt" use:enhance={busy}>
				<Field id="pickup" label="Pickup" hint="The gear is checked again for the new time." error={form?.moved && !form.moved.ok ? form.moved.message : null}>
					{#snippet control(a)}<input type="datetime-local" name="pickup" {...a} defaultValue={form?.moved && !form.moved.ok && form.moved.asked ? form.moved.asked : data.pickupInput} required />{/snippet}
				</Field>
				<button class="btn quiet">Change it</button>
			</form>
		{/key}
	</Fold>
	{#if form?.moved?.ok}<Notice tone="ok" role="status">{form.moved.message} Pickup is {whenText(b.pickup_at)}.</Notice>{/if}
{/if}

{#if live}
	<Fold title="Change the return time" note={isNoEnd(b.return_at) ? 'No end date' : dayText(b.return_at)} open={!!form?.due && !form.due.ok} id="due">
		<!-- The refusal is said once, under the field. -->
		{#key b.return_at}
			<form method="POST" action="?/due" use:enhance={busy}>
				<Field id="return" label="Due back" hint="Later is checked against every {word} after this one." error={form?.due && !form.due.ok ? form.due.message : null}>
					{#snippet control(a)}<input type="datetime-local" name="return" {...a} defaultValue={dueAns && !dueAns.ok && dueAns.asked ? dueAns.asked : data.returnInput} required={!isNoEnd(b.return_at)} />{/snippet}
				</Field>
				<label class="check"><input type="checkbox" name="no_end" value="yes" checked={dueAns && !dueAns.ok ? !!dueAns.noEnd : isNoEnd(b.return_at)} /> No end date <span class="muted">It stays out until it is brought back, and is never late.</span></label>
				{#if dueAns && !dueAns.ok && dueAns.refused}<AllowOnce id="due" refused={dueAns.refused} mayAllow={!!dueAns.mayAllow} allow={dueAns.allow} reason={dueAns.reason} button="Change it anyway" />{:else}<button class="btn quiet">Change it</button>{/if}
			</form>
		{/key}
	</Fold>
	{#if form?.due?.ok}<Notice tone="ok" role="status">{form.due.message}{isNoEnd(b.return_at) ? '' : ` Due back ${whenText(b.return_at)}.`}</Notice>{/if}
{/if}
