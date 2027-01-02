<script lang="ts">
	// Put tags on gear. One box takes everything: a label puts its gear in hand, a tag goes on what is in hand, then the
	// next label. A USB reader or a person types into it; an Android phone taps, and writes on the tag the link that opens
	// this gear's page from any phone. Works as a plain post without JavaScript.
	import { tick } from 'svelte';
	import { enhance } from '$lib/enhance';
	import { deserialize } from '$app/forms';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import CameraScan from '$lib/components/CameraScan.svelte';
	import { play, soundOn } from '$lib/scan-sound';
	import { eitherKind, keepTag, sayWord, splitTap, tapText } from '$lib/tag-number';
	import { canTap, ourLink, Taps, whyNot, type Tap } from './nfc.ts';
	import type { Gear, Step } from './tagging.ts';
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	let last: Step | null = $state.raw(null);
	const posted = $derived(form as unknown as Step | null);
	const now = $derived(last ?? posted);
	const gear = $derived((now ? now.gear : data.gear) as Gear | null);
	const say = $derived(now ? { ok: now.ok, text: now.message } : null);
	let extra = $state('');
	let origin = $state('');
	let can = $state(false), on = $state(false), nfc = $state(''), device = $state('');
	/** The last tag held something of somebody else's: written over only once a person says so. */
	let mayOver = $state(false), held = $state(false);
	/** What got a tag on this page, and how many: things are counted, not tags. */
	let put = $state<Record<string, { name: string; n: number }>>({});
	const things = $derived(Object.values(put));
	const key = (g: Gear) => `${g.kind}${g.id}`;
	/** A person said this gear gets one more. */
	let another = $state('');
	/** What is in hand has just got a tag, so one more is asked about first. */
	const full = $derived(!!gear && another !== key(gear) && (!!put[key(gear)] || (!last && !!posted?.on)));
	/** A tag read before its label, or a second one that waits for a yes. */
	const waits = $derived((now ? now.wait : (data.held as string)) ?? '');
	const waitNumber = $derived(keepTag(splitTap(waits)?.number ?? sayWord(waits)?.number ?? waits));
	let box: HTMLInputElement | undefined = $state();
	/** Opened for this one thing, and it has its tag: what is left is the next label, or one more tag if a person says so. */
	const rested = $derived(!!data.may && !!gear && !waits && !!data.one && !!say?.ok && !!now?.on && another !== key(gear));
	/** On a phone the box and its camera are folded away then, until the next label is asked for. */
	let typing = $state(false);
	let camera: CameraScan | undefined = $state(), canCamera = $state(false);
	async function next(e: Event) {
		e.preventDefault();
		typing = true;
		await tick();
		if (canCamera) void camera?.start();
		else box?.focus();
	}
	const kindsFor = (code: string) => (eitherKind(code) ? ['rfid', 'nfc'] : ['rfid']);
	const taps = new Taps();

	$effect(() => {
		origin = location.origin;
		can = canTap();
		if (!can) device = whyNot(navigator.userAgent, window.isSecureContext);
		return () => taps.stop();
	});

	async function send(raw: string, second = false): Promise<Step | null> {
		const body = new FormData();
		body.set('code', raw);
		if (gear) body.set(gear.kind, String(gear.id));
		if (!second && full) body.set('one', '1');
		if (!second && waits) body.set('held', waits);
		try {
			const res = await fetch('?/read', { method: 'POST', body, headers: { accept: 'application/json', 'x-sveltekit-action': 'true' } });
			const out = deserialize(await res.text());
			if (out.type === 'redirect') return location.assign(out.location), null;
			return out.type === 'error' ? { ok: false, message: out.error?.message ?? 'Something went wrong. Try again.', gear } : (out.data as unknown as Step);
		} catch {
			return { ok: false, message: 'That wasn’t sent: the connection dropped. Try again.', gear };
		}
	}
	// A reader is faster than an answer: what comes in meanwhile waits its turn, in order, and none is dropped.
	const queue: Array<{ raw: string; tap?: Tap; second?: boolean }> = [];
	let working = false;
	async function read(raw: string, tap?: Tap, second = false) {
		queue.push({ raw, tap, second });
		if (working) return;
		working = true;
		for (let next = queue.shift(); next; next = queue.shift()) await one(next.raw, next.tap, next.second);
		working = false;
		box?.focus({ preventScroll: true });
	}
	async function one(raw: string, tap?: Tap, second = false) {
		extra = '';
		held = false;
		const waited = waits, r = await send(raw, second);
		if (r) {
			last = r;
			if (r.gear && r.on && !r.on.already) {
				const k = key(r.gear);
				put[k] = { name: r.gear.name, n: (put[k]?.n ?? 0) + 1 };
				another = '';
				typing = false;
			}
			// The tag that waited isn't at the phone now, so its link can't be written yet.
			if (r.ok && r.on && r.gear && (waited || second) && can) extra = 'Hold the phone to it once more to write its link.';
			else if (r.ok && r.on && tap && r.gear) await link(tap, r.gear);
			// Opened for this one thing: it has its tag, so the phone stops. The next piece starts with its own label.
			if (data.one && r.ok && r.on && on && !held && !waited) {
				await start();
				rests = true;
			} else if (rests && r.ok && r.gear && !r.on) await start();
			if (soundOn()) play(r.ok ? 'ok' : 'no');
		}
	}
	/** The tag is on it: write its link, unless the tag already says so or holds something that isn't ours. */
	async function link(tap: Tap, g: Gear) {
		const want = location.origin + g.path;
		if (tap.link === want) return void (extra = 'Its link is right.');
		if (!tap.empty && !ourLink(tap.link) && !mayOver) {
			held = true;
			extra = 'Something else is written on this tag, so it was left as it is. It still scans here by its number.';
			return;
		}
		const why = await taps.write(want);
		mayOver = false;
		extra = why ? `${why} It still scans here by its number. Hold the phone to it again to try the link once more.` : 'Its link is written: any phone held to it opens this page.';
	}
	/** The phone stopped by itself after a tag. The next label in hand wakes it: it was allowed to read already. */
	let rests = false;
	async function start() {
		rests = false;
		if (on) {
			taps.stop();
			on = false;
			nfc = '';
			return;
		}
		nfc = 'Starting…';
		const why = await taps.start((t) => void read(tapText(t.number, t.link), t), (w) => (nfc = w));
		on = !why;
		nfc = why ?? '';
	}
	const go = ({ formData, cancel }: { formData: FormData; cancel: () => void }) => {
		cancel();
		const raw = String(formData.get('code') ?? '').trim();
		if (box) box.value = '';
		if (raw) void read(raw);
	};
	const off = () => async ({ result }: { result: { type: string; data?: unknown } }) => {
		if (result.type === 'success' || result.type === 'failure') {
			last = result.data as Step;
			extra = '';
		}
	};
</script>

<PageHeader title={data.one && gear ? `Tags on ${gear.name}` : 'Tag gear'} crumbs={data.one && gear ? [{ href: `/admin/${gear.kind === 'kit' ? 'kits' : 'items'}`, label: gear.kind === 'kit' ? 'Kits' : 'Items' }, { href: `/admin${gear.href}`, label: gear.name }] : [{ href: '/admin/p/tags', label: 'Tags' }]} />

{#if !data.may}<Notice tone="warn">Your role can’t change the catalog, so it can’t add or take off tags. Ask an administrator.</Notice>{/if}

<Card headingId="hand-h" weight="main" title={gear ? gear.name : waits ? 'Scan the label of the gear this tag goes on' : 'Scan the gear’s label first'}>
	{#if gear}
		<p class="hand"><a class="code" href="/admin{gear.href}">{gear.code}</a> <span class="muted">{gear.kind === 'kit' ? 'The whole case' : 'One item'}. {gear.tags.length ? '' : 'No tag on it yet.'}</span></p>
		{#if gear.tags.length}
			<ul class="tags">
				{#each gear.tags as t (t.code)}
					<li><span><span class="mono">{t.code}</span> <span class="pill">{t.kind === 'rfid' ? 'RFID tag' : 'NFC tag'}</span></span>
						{#if data.may && data.many && eitherKind(t.code)}<form method="POST" action="?/kind" use:enhance={off}><input type="hidden" name={gear.kind} value={gear.id} /><input type="hidden" name="tag" value={t.code} /><input type="hidden" name="to" value={t.kind === 'rfid' ? 'nfc' : 'rfid'} /><button class="btn quiet small">It is {t.kind === 'rfid' ? 'an NFC' : 'an RFID'} tag</button></form>{/if}
						{#if data.may}<form method="POST" action="?/off" use:enhance={off}><input type="hidden" name={gear.kind} value={gear.id} /><input type="hidden" name="tag" value={t.code} /><button class="btn quiet small">Take off{' '}<span class="visually-hidden">tag {t.code}</span></button></form>{/if}</li>
				{/each}
			</ul>
		{/if}
		{#if data.may && gear.maybe.length}
			<ul class="tags">
				{#each gear.maybe as t (t.code)}
					<li><span><span class="mono">{t.code}</span> <span class="muted">One of its other codes. Is it a tag’s number?</span></span>
						{#each kindsFor(t.code) as to (to)}<form method="POST" action="?/kind" use:enhance={off}><input type="hidden" name={gear.kind} value={gear.id} /><input type="hidden" name="tag" value={t.code} /><input type="hidden" name="to" value={to} /><button class="btn quiet small">It is an {to === 'rfid' ? 'RFID' : 'NFC'} tag</button></form>{/each}</li>
				{/each}
			</ul>
		{/if}
	{:else if waits}<p class="hand">This tag waits for it: <span class="mono">{waitNumber}</span></p>
	{:else}<p class="hand muted">Then its tag, then the next label. The tag goes on whatever was scanned last.</p>{/if}

	<div class="answer" role="status" aria-live="polite">
		{#if say}<Notice tone={say.ok ? 'ok' : 'error'}>{say.text}{#if extra}{' '}{extra}{/if}</Notice>{/if}
		{#if held && !mayOver}<p><button type="button" class="btn quiet small" onclick={() => { mayOver = true; extra = 'Hold the phone to it once more to write over it.'; }}>Write our link over it</button></p>{/if}
	</div>
	{#if data.may && gear && waits}
		<form method="POST" action="?/read" class="next" use:enhance={({ cancel }) => { cancel(); void read(waits, undefined, true); }}>
			<input type="hidden" name={gear.kind} value={gear.id} /><input type="hidden" name="code" value={waits} />
			<button class="btn quiet small">Put it on {gear.name} too</button>
		</form>
	{:else if rested && gear && !typing}
		<div class="next">
			{#if can}<a class="btn big" href="/admin/p/tags/add" onclick={next}><Icon name="scan" />Next: scan a label</a>{/if}
			<button type="button" class="btn quiet js" onclick={() => { another = key(gear!); if (can && !on) void start(); else box?.focus(); }}>Add another tag to this</button>
		</div>
	{/if}

	{#if data.may}
		{#if can && !rested}
			<div class="tap">
				<button type="button" class="btn big" class:quiet={on} aria-pressed={on} onclick={start}><Icon name="tap" />{on ? 'Stop' : gear ? 'Hold the phone to its tag' : 'Read with this phone'}</button>
				{#if on}<p class="ready"><span class="pulse" aria-hidden="true"><Icon name="tap" /></span>{gear ? `Hold the back of the phone to the tag for ${gear.name}.` : 'Hold the back of the phone to a tag to see what it is on.'}</p>{/if}
				{#if nfc}<p role="status">{nfc}</p>{/if}
			</div>
		{/if}
		<form method="POST" action="?/read" use:enhance={go} class="scanbox" class:folded={can && rested && !typing}>
			{#if gear}<input type="hidden" name={gear.kind} value={gear.id} />{/if}
			{#if full}<input type="hidden" name="one" value="1" />{/if}
			{#if waits}<input type="hidden" name="held" value={waits} />{/if}
			<div class="field">
				<label for="code">{rested ? 'Scan the next label' : gear ? 'Read its tag, or scan the next label' : 'Scan a label'}</label>
				<!-- svelte-ignore a11y_autofocus -->
				<input bind:this={box} type="text" id="code" name="code" autofocus={!can} autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go" />
			</div>
			<button class="btn" class:quiet={can}><Icon name="check" />Enter</button>
			<CameraScan bind:this={camera} bind:able={canCamera} id="code" once onscan={(raw) => void read(raw)} />
		</form>
		{#if things.length}<p class="muted">{things.length === 1 && things[0].n > 1 ? `${things[0].n} tags on ${things[0].name} just now.` : `${things.length} ${things.length === 1 ? 'thing' : 'things'} tagged just now.`}</p>{/if}
	{/if}
</Card>

{#if gear && origin}
	<Fold title="Its link" note="to write with another app">
		<p>An iPhone held to the tag opens this address. An Android phone writes it here by itself. To write it with another app, use:</p>
		<p class="mono link">{origin}{gear.path}</p>
	</Fold>
{/if}
{#if device && !gear}<p class="card muted device">{device}</p>{/if}

<style>
	.hand { margin: 0 0 var(--space-3); }
	.tags { list-style: none; margin: 0 0 var(--space-3); padding: 0; }
	.tags li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-2) 0; border-top: 1px solid var(--line); }
	.tags li > span { flex: 1 1 14rem; }
	.tags form { flex: none; }
	.tags .btn { white-space: nowrap; }
	.mono { overflow-wrap: anywhere; }
	.answer:empty { display: none; }
	.next { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: var(--space-3) 0; }
	:global(html:not(.js)) .js { display: none; }
	.folded { display: none; }
	.tap { display: grid; gap: var(--space-2); margin: var(--space-4) 0; justify-items: start; }
	.tap p { margin: 0; }
	.big { min-height: 3.25rem; }
	.ready { display: flex; align-items: center; gap: var(--space-2); font-weight: var(--weight-strong); }
	.pulse { display: inline-flex; color: var(--accent-ink); animation: pulse 1.6s ease-in-out infinite; }
	@keyframes pulse { 50% { opacity: 0.35; } }
	@media (prefers-reduced-motion: reduce) { .pulse { animation: none; } }
	@media (max-width: 40rem) { .big { width: 100%; justify-content: center; } }
	.link { user-select: all; }
	.device { max-width: none; }
</style>
