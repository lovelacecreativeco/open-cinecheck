<script lang="ts">
	// What the tags come to while they are still being read: a big count, the name of the case, and its pieces ticking in.
	// Asked of the page's own `live` action, one question at a time, so a fast reader never piles them up. If an answer
	// doesn't come, the count of tags still grows, and the button under it still works.
	import { deserialize } from '$app/forms';
	import Icon from '$lib/components/Icon.svelte';
	import type { Heard } from './heard.ts';
	let { numbers, form, small = false }: { numbers: string[]; form: HTMLFormElement | null | undefined; small?: boolean } = $props();
	let heard = $state.raw<Heard | null>(null);
	let asking = false, again = false, gone = false, timer: ReturnType<typeof setTimeout> | null = null;
	const FIELDS = ['id', 'way', 'booking', 'audit', 'kit'];

	async function ask() {
		if (gone || !form) return;
		if (asking) return void (again = true);
		asking = true;
		again = false;
		const from = Date.now(), body = new FormData(), typed = new FormData(form);
		for (const f of FIELDS) if (typed.get(f)) body.set(f, String(typed.get(f)));
		body.set('tags', numbers.join('\n'));
		try {
			const res = await fetch('?/live', { method: 'POST', body, headers: { accept: 'application/json', 'x-sveltekit-action': 'true' } });
			const out = deserialize(await res.text());
			if (out.type === 'success' && out.data?.heard) heard = out.data.heard as Heard;
		} catch {
			// The next tag asks again.
		}
		// A long list takes longer to look up: it is asked about less often.
		setTimeout(() => {
			asking = false;
			if (again) void ask();
		}, Math.min(3000, Math.max(250, Date.now() - from)));
	}
	const soon = () => {
		if (timer) clearTimeout(timer);
		timer = setTimeout(() => void ask(), 120);
	};
	$effect(() => {
		void numbers.length;
		soon();
	});
	$effect(() => {
		const f = form;
		f?.addEventListener('change', soon);
		return () => f?.removeEventListener('change', soon);
	});
	$effect(() => () => {
		gone = true;
		if (timer) clearTimeout(timer);
	});
	const named = $derived(!!heard && (heard.of !== null || heard.have > 0));
</script>

<div class="heard" class:whole={heard?.whole} class:small>
	<p class="figure" role="status">
		{#if named && heard}
			<span class="n"><strong>{heard.have}</strong>{#if heard.of !== null}{' '}<span class="of">of {heard.of}</span>{/if}</span>
			<span class="what"><span class="title">{heard.title}</span> <span class="words">{#if heard.whole}<Icon name="ok" />{/if}{heard.words}</span></span>
		{:else}
			<span class="n"><strong>{numbers.length}</strong></span>
			<span class="what"><span class="title">{numbers.length === 1 ? 'tag' : 'tags'}</span> <span class="words">{numbers.length ? 'None of them is on anything of yours yet.' : 'The names show here as they are read.'}</span></span>
		{/if}
	</p>
	{#if heard?.rows.length}
		<ul>
			{#each heard.rows as r, i (`${r.code}:${i}`)}<li class:have={r.have}><span class="mark" aria-hidden="true">{#if r.have}<Icon name="check" />{/if}</span><span><span class="visually-hidden">{r.have ? 'Here: ' : 'Not yet: '}</span>{r.name}{#if r.code}{' '}<span class="code">{r.code}</span>{/if}{#if r.note}<span class="note">{r.note}</span>{/if}</span></li>{/each}
		</ul>
		{#if heard.more}<p class="also">And {heard.more} more.</p>{/if}
	{/if}
	{#if heard?.also}<p class="also">{heard.also}</p>{/if}
</div>

<style>
	.heard { border: 1px solid var(--line); border-radius: var(--radius); padding: var(--space-4); margin: 0 0 var(--space-3); }
	.heard.whole { border-color: var(--ok); background: var(--ok-bg); }
	.figure { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); margin: 0; }
	/* Read from where the case stands, not from the chair. */
	.n { font-size: clamp(2.75rem, 1.5rem + 5vw, 5rem); line-height: 1; font-weight: var(--weight-heavy); letter-spacing: -0.03em; font-variant-numeric: tabular-nums; white-space: nowrap; }
	.small .n { font-size: 2.5rem; }
	.of { color: var(--muted); font-weight: var(--weight-strong); }
	.whole .n, .whole .of { color: var(--ok); }
	.what { flex: 1 1 14rem; min-width: 0; display: grid; gap: var(--space-1); }
	.title { font-size: var(--text-xl); line-height: 1.2; font-weight: var(--weight-heavy); overflow-wrap: anywhere; }
	.words { display: inline-flex; align-items: center; gap: var(--space-2); }
	/* Muted gray is too faint on the green. */
	.whole li, .whole .note, .whole .also { color: inherit; }
	.whole .words { font-weight: var(--weight-strong); }
	ul { list-style: none; margin: var(--space-3) 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr)); gap: 0 var(--space-4); }
	li { display: flex; gap: var(--space-2); align-items: flex-start; padding: var(--space-2) 0; color: var(--muted); overflow-wrap: anywhere; min-width: 0; }
	li.have { color: inherit; font-weight: var(--weight-strong); }
	.mark { flex: none; display: grid; place-items: center; width: 1.4rem; height: 1.4rem; border: 2px solid var(--line-strong, var(--line)); border-radius: 50%; }
	.have .mark { border-color: var(--ok); color: var(--ok); }
	.mark :global(.icon) { width: 0.95rem; height: 0.95rem; }
	.note { display: block; color: var(--muted); font-weight: var(--weight-body, 400); font-size: var(--text-sm); }
	.also { margin: var(--space-2) 0 0; color: var(--muted); }
	@media (max-height: 30rem) { .n { font-size: 2.5rem; } .heard { padding: var(--space-3); } }
</style>
