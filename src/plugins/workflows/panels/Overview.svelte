<script lang="ts">
	// About the workflow: whether it is on, what it still needs, and how its last 30 days went.
	import { enhance } from '$app/forms';
	import Icon from '$lib/components/Icon.svelte';
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import { whenText } from '$lib/format';
	import { addresses } from '../editor-page.ts';
	import OnButtons from './OnButtons.svelte';
	import type { SubmitFunction } from '@sveltejs/kit';
	import type { EditorView } from '../editor-page.ts';
	let { d, data, just, quietly }: { d: EditorView; data: Record<string, unknown>; just: string; quietly: SubmitFunction } = $props();
	const { open, post } = $derived(addresses(d.id));
	const n = $derived(data.figures as { done: number; failed: number; going: number; time: string });
</script>

<section class="state">
	{#if d.status === 'active'}
		<p><strong>It is on.</strong> Version {d.live?.number}, published {whenText(d.live!.at)} by {d.live!.by}, and it acts as them.{#if d.next}{' '}<strong>{d.next}</strong>{/if}{#if d.changed} The drawing has changes that aren’t published.{/if}</p>
		{#if d.may && !just}<OnButtons {d} {quietly} />{/if}
	{:else if d.status === 'paused'}
		<p><strong>It is off.</strong> {d.pausedWhy || 'Nothing starts, and what was under way waits.'}</p>
		{#if d.may}<form method="POST" action={post('resume')} use:enhance={quietly}><button class="btn quiet small">Turn version {d.live?.number} on again</button></form>{/if}
	{:else if d.status === 'archived'}
		<p><strong>It is archived.</strong> It is off, and out of the list.</p>
		{#if d.may}<div class="pair"><form method="POST" action={post('archive')}><input type="hidden" name="away" value="no" /><button class="btn quiet small">Bring it back</button></form><ConfirmDialog action={post('delete')} title="Delete this workflow for good?" trigger="Delete it" confirm="Delete it" small quiet><p>Its versions and all its runs go with it. This can’t be undone.</p></ConfirmDialog></div>{/if}
	{:else}<p><strong>It is a draft.</strong> Nothing happens until it is published.</p>{/if}
</section>
{#if d.empty}
	<section><h2>Begin</h2><ol class="begin"><li><a href={open({ step: 'trigger' })}>Choose what starts it</a></li><li><a href={open({ add: 'start' })}>Add the first step</a></li><li>Press Try it, then Publish</li></ol><p class="muted">Or take <a href="/admin/p/workflows/templates">one that is ready to use</a> and change it.</p></section>
{:else if d.bad.length}
	<section><h2>Before it can run</h2><ul class="todo">{#each d.bad as b, i (i)}<li><a href={b.id ? open({ step: b.id }) : open({ add: 'start' })}><Icon name="alert" /><span><strong>{b.title}</strong>{#each b.why as w, j (j)}<span class="why">{w}</span>{/each}</span></a></li>{/each}</ul></section>
{:else if d.status !== 'active' || d.changed}<Notice tone="ok">Everything is filled in. {d.may ? 'Try it, then publish it.' : 'Somebody who may publish workflows can turn it on.'}{#if d.status !== 'active' && d.next}{' '}{d.next.replace(/^Next run/, 'Once it is on, it runs')}{/if}</Notice>{/if}
{#if d.heed.length}<Notice tone="warn" title="Steps that would fail for now">{#each d.heed as h, i (i)}<span class="why"><a href={open({ step: h.id })}>{h.title}</a>: {h.why}</span>{/each}</Notice>{/if}
{#if d.live}
	<section><h2>The last 30 days</h2><div class="tiles"><a class="fig ok" href="/admin/p/workflows/runs?w={d.id}&show=done"><b>{n.done}</b>Completed</a><a class="fig bad" href="/admin/p/workflows/runs?w={d.id}&show=failed"><b>{n.failed}</b>Failed</a><a class="fig now" href="/admin/p/workflows/runs?w={d.id}&show=going"><b>{n.going}</b>Under way</a><span class="fig"><b>{n.time || '0'}</b>{n.time ? 'On average' : 'None yet'}</span></div></section>
{/if}
{#if d.about}<section><h2>What it is for</h2><p>{d.about}</p></section>{/if}
<nav class="more" aria-label="More about this workflow"><a href={open({ panel: 'settings' })}><Icon name="settings" />Name, what it is for, who hears when it fails</a><a href={open({ panel: 'versions' })}><Icon name="copy" />Versions{d.live ? '' : ' (none yet)'}</a><a href={open({ panel: 'changes' })}><Icon name="clock" />Changes</a></nav>

<style>
	:global(.beside) section { margin-bottom: var(--space-5); }
	:global(.beside) h2 { font-size: var(--text-md); margin-bottom: var(--space-2); }
	.small { font-size: var(--text-sm); }
	.why { display: block; color: var(--muted); font-size: var(--text-sm); font-weight: var(--weight-regular); }
	.todo, .more { list-style: none; margin: 0; padding: 0; }
	.todo a { display: flex; gap: var(--space-2); padding: var(--space-2) 0; border-bottom: 1px solid var(--line); color: var(--text); text-decoration: none; }
	.todo a:hover strong { text-decoration: underline; }
	.todo a > :global(.icon) { color: var(--err); margin-top: 0.15em; }
	.begin { margin: 0 0 var(--space-3); padding-left: var(--space-5); }
	.begin li { margin-bottom: var(--space-1); }
	.tiles { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-2); }
	.fig { display: flex; flex-direction: column; padding: var(--space-2) var(--space-3); border-radius: var(--radius); background: var(--quiet); color: var(--muted); font-size: var(--text-sm); text-decoration: none; }
	.fig b { font-size: var(--text-md); font-weight: var(--weight-semibold); }
	.fig.ok { background: var(--ok-bg); color: var(--ok); }
	.fig.bad { background: var(--err-bg); color: var(--err); }
	.fig.now { background: var(--info-bg); color: var(--info); }
	a.fig:hover { text-decoration: underline; }
	.more { display: grid; border-top: 1px solid var(--line); }
	.more a { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-3) 0; border-bottom: 1px solid var(--line); color: var(--text); text-decoration: none; font-size: var(--text-sm); }
	.more a:hover { text-decoration: underline; }
	.pair { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	:global(.beside) h2 { scroll-margin-top: 5.5rem; }
	:global(.beside) h2:focus { outline: none; }
</style>
