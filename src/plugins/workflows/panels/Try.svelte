<script lang="ts">
	// Walks the drawing as it stands and says what each step would do. Nothing is changed.
	import { enhance } from '$app/forms';
	import Icon from '$lib/components/Icon.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import Tried, { type TriedNow } from '../Tried.svelte';
	import { addresses } from '../editor-page.ts';
	import RunNow from './RunNow.svelte';
	import type { SubmitFunction } from '@sveltejs/kit';
	import type { EditorView } from '../editor-page.ts';
	let { d, data, quietly }: { d: EditorView; data: Record<string, unknown>; quietly: SubmitFunction } = $props();
	const { post } = $derived(addresses(d.id));
	const tried = $derived(data.tried as TriedNow | undefined);
	const asks = $derived((data.asks ?? []) as Array<{ key: string; label: string; type: string; required: boolean }>);
</script>

<div class="head"><span class="sign"><Icon name="action" /></span><div><h2>Try it</h2><p class="muted">Nothing is changed and nobody hears of it</p></div></div>
<p class="muted">It walks the drawing as it stands. Searches are real. What would change something, send something or wait only says what it would do.</p>
<form method="GET" action="#tried" class="try-form"><input type="hidden" name="id" value={d.id} /><input type="hidden" name="panel" value="try" /><input type="hidden" name="go" value="1" />
	{#if data.tryKind}<div class="field"><label for="about">With {data.tryKind === 'item' || data.tryKind === 'invoice' ? 'an' : 'a'} {String(data.tryKind).replace(/_/g, ' ')}, by its number</label><input type="number" min="1" id="about" name="about" value={(data.about as number | null) ?? ''} placeholder="The newest" /></div>{/if}
	{#each asks as a (a.key)}{@const v = (data.answers as Record<string, string>)[a.key]}<div class="field"><label for="f-{a.key}">{a.label}{a.required ? '' : ' (optional)'}</label>{#if a.type === 'yesno'}<select id="f-{a.key}" name="f.{a.key}"><option value="no">No</option><option value="yes" selected={v === 'yes'}>Yes</option></select>{:else}<input type={a.type === 'number' ? 'number' : a.type === 'day' ? 'date' : 'text'} step="any" id="f-{a.key}" name="f.{a.key}" value={v} />{/if}</div>{/each}
	<button class="btn">Try it now</button></form>
{#if data.tryNo}<Notice tone="error" id="tried" role="alert">{data.tryNo}</Notice>{/if}
{#if tried}
	<Tried {tried} />
	{#if d.may && d.status !== 'archived' && !d.bad.length && (d.changed || d.status !== 'active') && tried.starts}<form method="POST" action={post('publish')} use:enhance={quietly} class="on-now"><input type="hidden" name="rev" value={d.rev} /><button class="btn">Publish it</button>{#if d.next && d.status !== 'active'}<p class="muted small">{d.next}</p>{/if}</form>
	{:else if d.may && d.status === 'active' && !d.changed && tried.starts && /^Next run/.test(d.next)}<div class="on-now"><RunNow {d} /><p class="muted small">Or leave it: {d.next.replace(/^Next/, 'next')}</p></div>{/if}
{/if}

<style>
	:global(.beside) h2 { font-size: var(--text-md); margin-bottom: var(--space-2); }
	.head { display: flex; gap: var(--space-3); align-items: flex-start; margin-bottom: var(--space-3); }
	.head h2, .head p { margin: 0; overflow-wrap: anywhere; }
	.head p { font-size: var(--text-sm); }
	.sign { display: grid; place-items: center; flex: none; width: 2.25rem; height: 2.25rem; border-radius: var(--radius); background: var(--quiet); }
	.small { font-size: var(--text-sm); }
	.try-form { margin-bottom: 0; }
	.on-now { display: grid; gap: var(--space-2); justify-items: start; margin-top: var(--space-4); padding-top: var(--space-3); border-top: 1px solid var(--line); }
	.on-now p { margin: 0; }
	:global(.beside) h2 { scroll-margin-top: 5.5rem; }
	:global(.beside) h2:focus { outline: none; }
</style>
