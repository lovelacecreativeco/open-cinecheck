<script lang="ts">
	// What people shared out of their mailboxes: the list, or one conversation as it was copied.
	import { at } from '$lib/addresses';
	import { whenText, whenYearText } from '$lib/format';
	import { moreId, type More } from '$lib/more';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(
		data as {
			title: string; up: { label: string; href: string };
			one: { id: number; subject: string; by: string; about: string; href: string | null; mine: boolean; may: boolean; open: string | null; follows: boolean } | null;
			mails: Array<{ id: number; from: string; email: string; to: string; at: string; words: string; files: string }>; more: More;
			rows: Array<{ id: number; subject: string; about: string; by: string; at: string; count: number }>
		}
	);
</script>

<PageHeader title={d.title} back={d.up} subtitle={d.one ? undefined : 'Out of people’s own mailboxes, because they chose to. Everybody who may open Mailboxes can read these.'}>
	{#snippet actions()}{#if d.one?.open}<a class="btn quiet" href={at(d.one.open)}>Open it in your mailbox</a>{/if}{#if d.one?.may}<ConfirmDialog action="?/stop" title="Stop sharing this conversation?" trigger="Stop sharing" confirm="Stop sharing" quiet>The copy is taken away for everybody. It stays in {d.one.mine ? 'your' : `${d.one.by}’s`} mailbox.{#snippet fields()}<input type="hidden" name="id" value={d.one?.id} />{/snippet}</ConfirmDialog>{/if}{/snippet}
</PageHeader>
{#if form?.message}<Notice tone={form.ok === false ? 'error' : 'ok'} focus>{form.message}</Notice>{/if}
{#if d.one}
	<p>About {#if d.one.href}<a href={at(d.one.href)}>{d.one.about}</a>{:else}{d.one.about}{/if}. Shared by {d.one.by}{d.one.follows ? '; new emails in it are added by themselves' : '. That mailbox isn’t connected any more, so nothing new is added'}.</p>
	{#each d.mails as m (m.id)}<article><header><strong>{m.from}</strong>{#if m.email !== m.from}<span class="muted">{m.email}</span>{/if}<time class="muted" datetime={m.at}>{whenYearText(m.at)}</time></header><p class="muted small">To {m.to || 'nobody'}</p><div class="words">{m.words}</div>{#if m.files}<p class="muted small">With {m.files}, in the mailbox of {d.one.by}.</p>{/if}</article>{/each}
{:else if d.rows.length}
	<div class="table-wrap"><table><caption class="sr-only">Shared conversations</caption><thead><tr><th scope="col">Conversation</th><th scope="col">About</th><th scope="col">Shared by</th><th scope="col">Newest</th></tr></thead><tbody>{#each d.rows as r, i (r.id)}<tr id={moreId(i, d.more)}><th scope="row"><a href={at(`/p/mailbox/shared?id=${r.id}`)}>{r.subject}</a> <span class="muted">{r.count}</span></th><td>{r.about}</td><td>{r.by}</td><td>{whenText(r.at)}</td></tr>{/each}</tbody></table></div>
	<ShowMore more={d.more} many="conversations" />
{:else}<EmptyState title="Nothing is shared yet">Open a conversation in your mailbox and choose what it is about, under “For the team”.</EmptyState>{/if}

<style>
	article { padding: var(--space-4) 0; border-top: 1px solid var(--line); max-width: 46rem; }
	article header { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); align-items: baseline; }
	article time { margin-left: auto; }
	.words { margin: var(--space-3) 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: var(--text-page); }
	.small { font-size: var(--text-sm); margin: 0; }
</style>
