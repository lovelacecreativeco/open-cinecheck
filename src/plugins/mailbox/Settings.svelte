<script lang="ts">
	// What a person sets for their own mailboxes: which are connected, their name and signature, and whether papers go from one.
	import { enhance } from '$lib/enhance';
	import { whenText } from '$lib/format';
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Connect from './Connect.svelte';
	type Box = { id: number; address: string; name: string; signature: string; papers: boolean; state: string; problem: string; checked: string | null; way: string; provider: string; hosts: string };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(
		data as {
			up: { label: string; href: string }; connected: boolean; said: string | null; problem: string | null; full: boolean; most: number;
			every: number; boxes: Box[]; ways: Array<{ id: string; label: string; problem: string | null }>; admin: boolean; own: string[]
		}
	);
</script>

<PageHeader title="Your mailboxes" subtitle="Only you see these, and only you can change them." back={d.up} />
{#if form?.message}<Notice tone={form.ok === false ? 'error' : 'ok'} focus>{form.message}</Notice>{:else if d.connected}<Notice tone="ok" focus>Connected.</Notice>{:else if d.said}<Notice tone="error" focus>The mailbox wasn’t connected. {d.said === 'off' ? 'That way in is switched off.' : 'Its permission wasn’t given, or the sign-in took too long. Try again.'}</Notice>{/if}
{#if d.problem}<Notice tone="error">A mailbox can’t be connected yet: {d.problem}</Notice>{/if}

{#each d.boxes as b (b.id)}<section class="box" aria-labelledby="box-{b.id}">
	<header><h2 id="box-{b.id}">{b.address}</h2><span class="pill {b.state === 'on' ? (b.problem ? 'warn' : 'ok') : 'error'}">{b.state === 'on' ? (b.problem ? 'Not reached just now' : 'Connected') : 'Stopped'}</span></header>
	<p class="muted">{b.way}, {b.hosts}. {b.state === 'on' ? `Read every ${d.every} minutes${b.checked ? `, last ${whenText(b.checked)}` : ''}.` : ''}</p>
	{#if b.problem}<p class="error-text">{b.problem}{#if b.provider} <a data-sveltekit-reload href="/signin/with/{b.provider}?purpose=own-mail&next=/admin/p/mailbox/settings">Connect it again</a>{:else if b.state === 'stopped'} Connect it again below, with the same address.{/if}</p>{/if}
	<form method="POST" action="?/save" use:enhance={() => ({ update }) => update({ reset: false })}><input type="hidden" name="id" value={b.id} />
		<Field id="name-{b.id}" label="Your name on what you send">{#snippet control(a)}<input {...a} type="text" name="name" maxlength="120" value={b.name} />{/snippet}</Field>
		<Field id="signature-{b.id}" label="Signature" hint="Stands under every email you write." optional>{#snippet control(a)}<textarea {...a} name="signature" rows="3" maxlength="2000" value={b.signature}></textarea>{/snippet}</Field>
		<label class="check"><input type="checkbox" name="papers" value="yes" checked={b.papers} /><span>Send invoices, quotes and other papers from this address too<span class="muted sub">When you press “Email it” anywhere in the program, it goes from you, and the answer comes back to you. Emails the program sends by itself stay as they are.</span></span></label>
		<div class="do"><button class="btn quiet">Save</button></div></form>
	<ConfirmDialog action="?/disconnect" title="Disconnect {b.address}?" trigger="Disconnect" triggerLabel="Disconnect {b.address}" confirm="Disconnect" quiet small enhance>The list, your labels on it and the password are taken away here. Nothing changes at your mail service, and what you shared stays shared.{#snippet fields()}<input type="hidden" name="id" value={b.id} />{/snippet}</ConfirmDialog>
</section>{/each}

{#if d.full}<p class="muted">You have {d.most} mailboxes here, the most there can be.</p>{:else}<Connect ways={d.ways} first={!d.boxes.length} {form} />{/if}

<style>
	.box { max-width: 46rem; margin-bottom: var(--space-6); padding-bottom: var(--space-5); border-bottom: 1px solid var(--line); }
	header { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); align-items: center; }
	h2 { margin: 0; font-size: var(--text-md); overflow-wrap: anywhere; }
	form { display: grid; gap: var(--space-4); margin: var(--space-3) 0; }
	.check { align-items: start; }
	.sub { display: block; font-size: var(--text-sm); }
</style>
