<!-- @component
A box for a scanner that types the code and presses Enter. It works as a plain post. With JavaScript the code is
taken at Enter and the box cleared at once, so the next label can arrive while this one is still being answered.

Scans are sent one after another, in the order they came, and the last few answers stay on screen, so a refusal
isn't wiped by the next answer. A refusal may offer the next step as a button ("Add Action camera and check it
out").

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `action` | `string` | required | Where a scan is posted. |
| `id` | `string` | required | The box's id. |
| `label` | `string` | required | The words above it. |
| `button` | `string` | required | The button's word. |
| `result` | `Result` | required | The page's last answer. |
| `hint` | `string` | none | A line that helps. |
| `focus` | `boolean` | `true` | Put the keyboard in the box when the page opens. |
| `quiet` | `boolean` | `false` | Draw the button as a quiet one. |
| `next` | `{ text: string; href: string; label: string } \| null` | none | A link shown after a good scan, for what usually comes next. |
| `onanswer` | `(a: NonNullable<Result>) => void` | none | Called with every answer. |
| `addAction` | `string` | none | Where the button under a refusal posts the code. |
| `countAction` | `string` | none | Where "how many came back" is posted, for counted stock's label. |

It takes no snippets.

```svelte
<ScanBox action="?/scan" id="code" label="Scan a label" button="Scan" result={form?.result} />
```
-->
<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { deserialize } from '$app/forms';
	import { goto, refreshAll } from '$app/navigation';
	import Icon from './Icon.svelte';
	import CameraScan from './CameraScan.svelte';
	import ScanWays from './ScanWays.svelte';
	import { dueBack } from '$lib/format';
	import { play, setSound, soundOn, toneFor } from '$lib/scan-sound';
	type Result = {
		ok: boolean; message: string; notes?: string[]; count?: { line: number; option: number | null; out: number; name: string };
		verdict?: string; who?: string; due?: string; held?: boolean; again?: boolean; action?: { label: string; href: string }; calm?: boolean;
		more?: Array<{ label: string; href: string }>;
		add?: { label: string; code: string; /** Out on this booking until now: checked in there first. */ from?: number };
		list?: { label: string; href: string; code: string }; problem?: string
	}
		| null
		| undefined;
	let { action, id, label, button, result, hint, focus = true, quiet = false, next, onanswer, addAction, countAction }: {
		action: string; id: string; label: string; button: string; result: Result; hint?: string; focus?: boolean; quiet?: boolean;
		next?: { text: string; href: string; label: string } | null; onanswer?: (a: NonNullable<Result>) => void; addAction?: string;
		countAction?: string
	} = $props();
	// Each answer is drawn fresh (keyed), so the brief settle-in plays on every scan, not on page load.
	let seq = $state(0);
	type Answer = NonNullable<Result> & { n: number; code: string; /** The tags one list answer stands for. */ tags?: string[] };
	const listHref = (l: { href: string; code: string }, tags = [l.code]) => `${l.href}${l.href.includes('?') ? '&' : '?'}heard=${tags.map(encodeURIComponent).join(',')}`;
	/** One trigger pull is many answers: those for the same list are one, and it stays on top while they come. */
	const LONG_LINK = 250;
	let listAt = 0;
	function put(a: Answer) {
		const now = Date.now(), old = a.list && answers.find((x) => x.list?.href === a.list!.href);
		if (a.list) {
			listAt = now;
			const tags = [...new Set([...(old?.tags ?? []), a.list.code])].slice(0, LONG_LINK);
			answers = [{ ...a, n: old ? old.n : a.n, tags }, ...answers.filter((x) => x !== old)].slice(0, KEEP);
		} else if (!a.ok && !a.calm && answers[0]?.list && now - listAt < 2000) answers = [answers[0], a, ...answers.slice(1)].slice(0, KEEP);
		else answers = [a, ...answers].slice(0, KEEP);
	}
	let answers: Answer[] = $state([]);
	let waiting = $state(0);
	const queue: Array<{ code: string; url?: string; body?: FormData }> = [];
	let running = false;
	const KEEP = 5;

	/** ok, refused, or waiting: a label a plugin is holding (a signature to make) isn't a refusal. */
	const kind = (a: NonNullable<Result>) => (a.ok ? '' : a.calm ? 'calm' : a.held ? 'waiting' : 'refused');
	const face = (a: NonNullable<Result>) => (a.ok ? 'ok' as const : a.calm ? 'info' as const : a.held ? 'clock' as const : 'stop' as const);
	const links = (a: NonNullable<Result>) => [...(a.action ? [a.action] : []), ...(a.more ?? [])];

	/** The page's answer to one scan: the first value in the action's data that looks like a scan answer. */
	function pick(data: unknown): Result {
		if (!data || typeof data !== 'object') return null;
		for (const v of Object.values(data as Record<string, unknown>)) if (v && typeof v === 'object' && 'message' in v && 'ok' in v) return v as Result;
		return null;
	}

	async function drain() {
		if (running || !form) return;
		running = true;
		while (queue.length) {
			const { code, url = form.action, body = new FormData() } = queue.shift()!;
			waiting = queue.length;
			if (code) body.set('code', code);
			let r: Result;
			try {
				const res = await fetch(url, { method: 'POST', body, headers: { accept: 'application/json', 'x-sveltekit-action': 'true' } });
				const out = deserialize(await res.text());
				if (out.type === 'redirect') {
					queue.length = 0;
					camera?.close();
					await goto(out.location, { refreshAll: true });
					break;
				}
				r = out.type === 'error' ? { ok: false, message: out.error?.message ?? 'Something went wrong.', verdict: 'Not sent' } : pick(out.data);
			} catch {
				r = { ok: false, message: 'That scan wasn’t sent: the connection dropped. Scan it again.', verdict: 'Not sent' };
			}
			if (r) {
				seq++;
				put({ ...r, n: seq, code });
				if (sound) play(toneFor(r));
				if (camOpen) camMessage = `${r.verdict ?? (r.ok ? 'Done' : 'Refused')}${r.calm ? ':' : '.'} ${r.message}`;
				onanswer?.(r);
			}
		}
		waiting = 0;
		running = false;
		showAnswer();
		await refreshAll();
	}
	let input: HTMLInputElement | undefined = $state();
	let form: HTMLFormElement | undefined = $state();
	let answerBox: HTMLDivElement | undefined = $state();
	// After a scan the whole answer is brought into view (a phone on its side has room for little else); the box keeps
	// focus without the browser scrolling back to it.
	function showAnswer() {
		if (camOpen) return;
		input?.focus({ preventScroll: true });
		const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		answerBox?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
	}

	// Sounds, for whoever is looking at the gear and not the screen: on or off is kept on this device.
	let sound = $state(false);
	let canSound = $state(false);
	$effect(() => {
		canSound = 'AudioContext' in window;
		sound = soundOn();
	});
	function toggleSound() {
		sound = !sound;
		setSound(sound);
		if (sound) play('ok');
		input?.focus({ preventScroll: true });
	}

	// The camera reads one label after another, each answered under the picture (CameraScan.svelte).
	let camera: CameraScan | undefined = $state();
	let camOpen = $state(false), camMessage = $state('');
	const take = (code: string) => {
		queue.push({ code });
		waiting = queue.length;
		void drain();
	};
</script>

<!-- The offer under a refusal belongs to this form of its own (the button's form attribute), so Enter in the scan box
     never presses it. With JavaScript its code joins the same queue as scans. -->
{#if addAction}
	<form id="{id}-add" method="POST" action={addAction} hidden use:enhance={({ formData, cancel, action: to }) => {
		cancel();
		const code = String(formData.get('add') ?? '').trim();
		if (!code) return;
		queue.push({ code, url: to.toString() });
		waiting = queue.length;
		void drain();
	}}></form>
{/if}
<!-- "How many came back": a form of its own too, so Enter in the scan box never counts anything. -->
{#if countAction}
	<form id="{id}-count" method="POST" action={countAction} hidden use:enhance={({ formData, cancel, action: to }) => {
		cancel();
		queue.push({ code: '', url: to.toString(), body: formData });
		waiting = queue.length;
		void drain();
	}}></form>
{/if}
{#snippet howMany(c: NonNullable<NonNullable<Result>['count']>)}
	<div class="how-many">
		<input type="hidden" form="{id}-count" name="line" value={c.line} />
		<input type="hidden" form="{id}-count" name="option" value={c.option ?? 'none'} />
		<div class="field"><label for="{id}-back">How many came back</label><input id="{id}-back" type="number" inputmode="numeric" form="{id}-count" name="back" min="1" max={c.out} defaultValue={c.out} required /></div>
		<button class="btn" form="{id}-count">Count back</button>
		<a href="#counted-h">Some missing or damaged?</a>
	</div>
{/snippet}
<form bind:this={form} method="POST" {action} class="scanbox" use:enhance={({ formData, cancel }) => {
	cancel();
	const code = String(formData.get('code') ?? '').trim();
	if (input) input.value = '';
	if (code) take(code);
}}>
	<div class="field">
		<label for={id}>{label}</label>
		{#if hint}<p class="hint" id="{id}-hint">{hint}</p>{/if}
		<!-- svelte-ignore a11y_autofocus -->
		<input bind:this={input} type="text" {id} name="code" autofocus={focus} autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go" aria-describedby="{hint ? `${id}-hint ` : ''}{id}-result" />
	</div>
	<div id="{id}-result" class="scan-result" role="status" aria-live="polite" bind:this={answerBox}>
		{#if answers.length}
			{#each answers as a, i (a.n)}
				<div class="scan-answer {kind(a)} {i === 0 ? 'pop' : 'earlier'}" data-result={i === 0 ? kind(a) || 'ok' : undefined} data-earlier={i === 0 ? undefined : kind(a) || 'ok'}>
					<Icon name={face(a)} />
					<div>
						<p class="verdict">{a.verdict ?? (a.ok ? 'Done' : 'Refused')}</p>
						{#if i === 0 && (a.who || a.due)}<p class="due">{#if a.due}<Icon name="clock" />{/if}{[a.who, a.due ? dueBack(a.due) : ''].filter(Boolean).join(' • ').replace(/^[dn](?=ue back|o end)/, (c) => c.toUpperCase())}</p>{/if}
						<p class="detail">{a.message}{#if a.tags && a.tags.length > 1}{' '}<b>{a.tags.length} tags so far.</b>{/if}</p>
						{#each a.notes ?? [] as n (n)}<p class="scan-note"><Icon name="alert" />{n}</p>{/each}
						{#if a.list && i === 0}<p class="next"><a class="btn small" href={listHref(a.list, a.tags)}>{a.list.label}</a></p>{/if}
						{#if a.problem}<p class="next"><a href={a.problem}>Came back damaged?</a></p>{/if}
						{#if i === 0 && a.ok && next}<p class="next">{next.text} <a href={next.href}>{next.label}</a></p>{/if}
						{#if i === 0 && !a.ok && links(a).length}<p class="next">{#each links(a) as l (l.href)}<a class="btn quiet small" href={l.href}>{l.label}</a>{' '}{/each}</p>{/if}
						{#if i === 0 && a.count && countAction}{@render howMany(a.count)}{/if}
						{#if i === 0 && !a.ok && a.add && addAction}<p class="next"><button class="btn small" form="{id}-add" name="add" value={a.add.code} formaction={a.add.from ? `${addAction}&from=${a.add.from}` : undefined}><Icon name="plus" />{a.add.label}</button></p>{/if}
					</div>
				</div>
			{/each}
		{:else if result}
			<div class="scan-answer {kind(result)}" data-result={kind(result) || 'ok'}>
				<Icon name={face(result)} />
				<div>
					<p class="verdict">{result.verdict ?? (result.ok ? 'Done' : 'Refused')}</p>
					{#if result.who || result.due}<p class="due">{#if result.due}<Icon name="clock" />{/if}{[result.who, result.due ? dueBack(result.due) : ''].filter(Boolean).join(' • ').replace(/^[dn](?=ue back|o end)/, (c) => c.toUpperCase())}</p>{/if}
					<p class="detail">{result.message}</p>
					{#each result.notes ?? [] as n (n)}<p class="scan-note"><Icon name="alert" />{n}</p>{/each}
					{#if result.list}<p class="next"><a class="btn small" href={listHref(result.list)}>{result.list.label}</a></p>{/if}
					{#if result.problem}<p class="next"><a href={result.problem}>Came back damaged?</a></p>{/if}
					{#if result.ok && next}<p class="next">{next.text} <a href={next.href}>{next.label}</a></p>{/if}
					{#if !result.ok && links(result).length}<p class="next">{#each links(result) as l (l.href)}<a class="btn quiet small" href={l.href}>{l.label}</a>{' '}{/each}</p>{/if}
					{#if result.count && countAction}{@render howMany(result.count)}{/if}
					{#if !result.ok && result.add && addAction}<p class="next"><button class="btn small" form="{id}-add" name="add" value={result.add.code} formaction={result.add.from ? `${addAction}&from=${result.add.from}` : undefined}><Icon name="plus" />{result.add.label}</button></p>{/if}
				</div>
			</div>
		{/if}
		{#if waiting}<p class="hint">Checking {waiting} more…</p>{/if}
	</div>
	<button class="btn {quiet ? 'quiet' : ''}"><Icon name={action.includes('checkin') || button === 'Check in' ? 'checkin' : 'checkout'} />{button}</button>
	<CameraScan bind:this={camera} bind:open={camOpen} bind:say={camMessage} {id} onscan={take} onclose={() => input?.focus()} />
	<ScanWays onscan={take} />
</form>
{#if canSound}<button type="button" class="btn quiet small sounds" aria-pressed={sound} onclick={toggleSound}><Icon name={sound ? 'sound' : 'quiet'} />Scan sounds {sound ? 'on' : 'off'}</button>{/if}


<style>
	.how-many { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-2) var(--space-3); margin-top: var(--space-2); }
	.how-many .field { margin: 0; }
	.how-many input { width: 6rem; }
	.sounds { margin-top: var(--space-3); }
	/* Said with a scan that went through (a plugin's note): amber, so the green answer above it still says it worked. */
	.scan-note { display: flex; gap: var(--space-2); align-items: start; margin: var(--space-2) 0 0; padding: var(--space-2) var(--space-3); border-radius: var(--radius); background: var(--warn-bg); color: var(--warn); font-weight: 600; }
	/* Nothing went wrong and nothing changed: what it is, and what can be done with it. */
	.scan-answer.calm { border-color: var(--line-strong); background: var(--panel); }
	.scan-answer.calm > :global(.icon) { color: var(--accent-ink); }
	.scan-answer.earlier.calm > :global(.icon) { color: var(--muted); }
	/* A label waiting on the booking (a signature first): amber, with the step to take, never read as a refusal. */
	.scan-answer.waiting { border-color: var(--warn); background: var(--warn-bg); }
	.scan-answer.waiting > :global(.icon) { color: var(--warn); }
	.scan-answer.earlier.waiting { border-color: var(--line); background: var(--panel); }
	.scan-answer.earlier.waiting > :global(.icon) { color: var(--muted); }
</style>
