<script lang="ts">
	// Takes what an RFID reader reads, by whichever kind of reader this device uses (readers.ts), into one list: a box of
	// text that posts as it is. Reading is a stream, so what it comes to shows as tags come in (Live.svelte), and a tag seen
	// twice counts once. The raw numbers stay folded away; without JavaScript they are the page.
	import { onMount, tick, untrack, type Snippet } from 'svelte';
	import Icon from '$lib/components/Icon.svelte';
	import { play, soundOn } from '$lib/scan-sound';
	import Live from './Live.svelte';
	import { numbersIn, setWrong, type ReaderKind } from './readers.ts';
	let { kinds, reader, speed, text = '', small = false, walk = 'walk around the case', chosen = $bindable(''), reading = $bindable(false), children }: {
		children: Snippet; walk?: string; reading?: boolean; kinds: ReaderKind[]; reader: string; speed: number; text?: string; small?: boolean;
		chosen?: string
	} = $props();
	const KEY = 'tags:reader', WORKED = 'tags:worked';
	let tags = $state(untrack(() => text));
	let id = $state(untrack(() => reader));
	const kind = $derived(kinds.find((k) => k.id === id) ?? kinds[0]);
	const numbers = $derived(numbersIn(tags));
	const wrong = $derived(setWrong(numbers));
	/** This kind has worked on this device: its steps fold away and the box is ready to read into. */
	let known = $state(false);
	let live = $state(false), port = $state(''), on = $state(false), box: HTMLTextAreaElement | undefined = $state();
	let stop: (() => Promise<void>) | null = null;
	$effect(() => {
		chosen = id;
	});
	onMount(() => {
		live = true;
		try {
			const mine = localStorage.getItem(KEY);
			if (mine && !new URL(location.href).searchParams.has('reader') && kinds.some((k) => k.id === mine)) id = mine;
			known = localStorage.getItem(WORKED) === id;
		} catch {
			// Storage is off: the program's choice stands.
		}
		const from = ['focusin', 'focusout'] as const, at = ['focus', 'blur'] as const;
		for (const e of from) document.addEventListener(e, look);
		for (const e of at) window.addEventListener(e, look);
		window.addEventListener('keydown', anywhere, true);
		look();
		return () => {
			void stop?.();
			for (const e of from) document.removeEventListener(e, look);
			for (const e of at) window.removeEventListener(e, look);
			window.removeEventListener('keydown', anywhere, true);
			clearTimeout(pause);
		};
	});
	// A reader that types sends its keys to whatever has the focus. This page takes them wherever that is, so nobody has to
	// press a box first. Only another box to type in, or another window, keeps them; then the page says so.
	let listening = $state(false), shown = $state(false);
	const typesIn = (t: EventTarget | null) =>
		t instanceof HTMLElement && (t.isContentEditable || t.matches('textarea, select, input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=file])'));
	const look = () => void setTimeout(() => (listening = document.hasFocus() && (document.activeElement === box || !typesIn(document.activeElement))), 0);
	function listen() {
		(document.activeElement as HTMLElement | null)?.blur();
		window.focus();
		look();
	}
	let run = '', runAt = 0, pause: ReturnType<typeof setTimeout> | undefined;
	/** Keys this close together are one number; a person pressing a key on the page is not. */
	const SAME = 250, SHORTEST = 4;
	function add() {
		clearTimeout(pause);
		if (run.length >= SHORTEST) tags = `${tags}${tags && !tags.endsWith('\n') ? '\n' : ''}${run}\n`;
		run = '';
	}
	function anywhere(e: KeyboardEvent) {
		if (kind.by !== 'keys' || e.ctrlKey || e.metaKey || e.altKey || typesIn(e.target)) return;
		const now = Date.now();
		if (now - runAt > SAME) run = '';
		if (e.key.length === 1 && (run || e.key !== ' ')) {
			run += e.key;
			runAt = now;
			if (run.length > 1) e.preventDefault();
			clearTimeout(pause);
			pause = setTimeout(add, SAME * 2);
		} else if ((e.key === 'Enter' || e.key === 'Tab') && run.length >= SHORTEST) {
			// The end of a number, not a press of whatever button has the focus.
			e.preventDefault();
			e.stopPropagation();
			add();
		}
	}
	/** Called as the list is sent. */
	function worked() {
		try {
			if (numbers.length && !wrong) localStorage.setItem(WORKED, id);
		} catch {
			// The steps show again next time.
		}
	}
	$effect(() => {
		const form = box?.form;
		form?.addEventListener('submit', worked);
		return () => form?.removeEventListener('submit', worked);
	});
	function pick(e: Event) {
		id = (e.currentTarget as HTMLSelectElement).value;
		// The menu would take the reader's first keys.
		(e.currentTarget as HTMLSelectElement).blur();
		known = false;
		void stop?.();
		try {
			localStorage.setItem(KEY, id);
		} catch {
			// Kept for this page only.
		}
	}
	let had = -1, card: HTMLDivElement | undefined = $state();
	/** The count is the page while a case is read: at the first tag it comes to the top, where a phone on its side shows it.
	 *  It grows as pieces answer, so it needs this much room under its top edge. */
	const ROOM = 320;
	async function show() {
		await tick();
		await new Promise(requestAnimationFrame);
		const at = card?.getBoundingClientRect();
		if (!at || document.activeElement === box || (at.top >= 0 && at.top + ROOM <= innerHeight)) return;
		card!.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
	}
	$effect(() => {
		const n = numbers.length;
		reading = n > 0;
		if (n > 0 && had === 0) void show();
		if (n > had && had > 0 && (kind.by === 'keys' || on) && soundOn()) untrack(() => play('ok'));
		had = n;
	});

	interface Port { open(o: { baudRate: number }): Promise<void>; close(): Promise<void>; readable: ReadableStream<Uint8Array> | null }
	const serial = () => (navigator as unknown as { serial?: { requestPort(): Promise<Port> } }).serial;
	/** A reader on a serial port: whole lines of text go in the box as they come. */
	async function connect() {
		if (on) return void (await stop?.());
		const s = serial();
		if (!s) return void (port = 'This browser can’t talk to a serial port. Use Chrome or Edge on a computer, or choose another kind of reader.');
		let p: Port;
		try {
			p = await s.requestPort();
			await p.open({ baudRate: speed });
		} catch (e) {
			port = (e as Error).name === 'NotFoundError' ? 'No reader was chosen.' : 'The reader didn’t open. Close any other program that is using it, then try again.';
			return;
		}
		const from = p.readable!.getReader(), words = new TextDecoder();
		on = true;
		port = 'Connected. Read away.';
		stop = async () => {
			stop = null;
			on = false;
			await from.cancel().catch(() => {});
			// A port only closes once nobody holds its stream.
			from.releaseLock();
			await p.close().catch(() => {});
		};
		let rest = '';
		try {
			for (;;) {
				const { value, done } = await from.read();
				if (done) break;
				const lines = (rest + words.decode(value, { stream: true })).split(/[\r\n]+/);
				rest = lines.pop() ?? '';
				const whole = lines.filter((l) => l.trim());
				if (whole.length) tags = `${tags}${tags && !tags.endsWith('\n') ? '\n' : ''}${whole.join('\n')}\n`;
			}
			if (on) port = 'The reader stopped.';
		} catch {
			port = 'The reader was unplugged. What it read is still here.';
		} finally {
			from.releaseLock();
			if (rest.trim()) tags += `${rest.trim()}\n`;
			on = false;
			void p.close().catch(() => {});
		}
	}
	async function choose(e: Event) {
		const input = e.currentTarget as HTMLInputElement, f = input.files?.[0];
		if (!f) return;
		tags = `${tags}${tags ? '\n' : ''}${await f.text()}`;
		input.value = '';
	}
	/** A reader that types can press Tab after a number: that is the next number, not the way out of the box. */
	let typedAt = 0;
	function key(e: KeyboardEvent) {
		if (e.key === 'Tab' && kind.by === 'keys' && !e.shiftKey && Date.now() - typedAt < 60) {
			e.preventDefault();
			tags += '\n';
		}
		if (e.key.length === 1) typedAt = Date.now();
	}
</script>

<div class="capture" class:small>
	<div class="main">
		{#if kind.by === 'keys'}
			<p class="state js" class:on={listening} role="status"><span class="dot" aria-hidden="true"></span>{#if !live}Getting ready…{:else if listening}<span class="say">Listening. Hold the trigger and {walk}.</span>{:else}Not listening. <button type="button" class="btn small" onclick={listen}>Press here to listen</button>{/if}</p>
		{:else if kind.by === 'serial'}
			<p class="state js" class:on><button type="button" class="btn" class:quiet={on} onclick={connect}><Icon name="plug" />{on ? 'Disconnect' : 'Connect the reader'}</button> <span role="status">{port}</span></p>
		{/if}
		<div class="field" class:nojs={kind.by !== 'file'}><label for="file">The list it made</label><input type="file" id="file" name="file" accept=".csv,.txt,.json,.tsv,text/*,application/json" onchange={choose} /></div>
		<div class="js live" bind:this={card}><Live {numbers} form={box?.form} {small} /></div>
		{#if wrong && live}<p class="wrong" role="alert">{wrong}</p>{/if}
		{@render children()}
		<p class="count js">{#if numbers.length}<span><strong>{numbers.length}</strong> {numbers.length === 1 ? 'tag' : 'different tags'} heard</span>{/if}
			{#if kind.by !== 'file'}<button type="button" class="btn quiet small" aria-expanded={shown} aria-controls="numbers" onclick={() => (shown = !shown)}>{shown ? 'Hide the numbers' : 'Show the numbers'}</button>{/if}
			{#if numbers.length}<button type="button" class="btn quiet small" onclick={() => { tags = ''; listen(); }}>Start over</button>{/if}</p>
		<div class="field numbers" class:shown={shown || kind.by === 'file'} id="numbers">
			<label for="tags">{kind.by === 'file' ? 'Or paste the list' : 'The numbers, one on a line'}</label>
			<textarea bind:this={box} id="tags" name="tags" rows={small ? 3 : 5} bind:value={tags} onkeydown={key} autocomplete="off" autocapitalize="off" spellcheck="false" class="mono"></textarea>
		</div>
	</div>
	<div class="setup">
		<div class="field kind">
			<label for="reader">Your reader</label>
			<select id="reader" name="reader" value={id} onchange={pick}>
				{#each kinds as k (k.id)}<option value={k.id}>{k.name}</option>{/each}
			</select>
			{#if !small}<p class="hint">{kind.line}</p>{/if}
		</div>
		{#if !small}<details open={!known}><summary>How to set it up</summary><ol class="steps">{#each kind.steps as s, i (i)}<li><span class="step-text">{s}</span></li>{/each}</ol></details>{/if}
	</div>
</div>

<style>
	/* What was read first; the reader and how it is set beside it where there is room, under it on a phone. */
	.capture { display: grid; gap: var(--space-5) var(--space-6); }
	.main, .setup { min-width: 0; }
	@media (min-width: 64rem) { .capture:not(.small) { grid-template-columns: minmax(0, 1fr) minmax(16rem, 22rem); } .capture:not(.small) .setup { border-left: 1px solid var(--line); padding-left: var(--space-5); } }
	/* Known before the page's script starts, so nothing jumps; the class is for a browser that can't say. */
	@media not (scripting: enabled) { :global(html:not(.js)) .js { display: none; } }
	@media (scripting: enabled) { .nojs, .numbers:not(.shown) { display: none; } }
	:global(html.js) .nojs, :global(html.js) .numbers:not(.shown) { display: none; }
	.live { scroll-margin-top: var(--space-2); }
	.steps { margin: 0; max-width: 62ch; }
	.kind select { max-width: 100%; }
	.kind .hint { margin-top: var(--space-2); }
	.state { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); margin: 0 0 var(--space-3); min-height: var(--target); font-weight: var(--weight-strong); }
	.say { flex: 1; min-width: 0; }
	.dot { flex: none; width: 0.75rem; height: 0.75rem; border-radius: 50%; border: 2px solid currentColor; }
	.on .dot { background: var(--ok); border-color: var(--ok); }
	textarea { width: 100%; max-width: none; }
	.count { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2) var(--space-3); margin: var(--space-3) 0; }
	.count strong { font-variant-numeric: tabular-nums; }
	.wrong { color: var(--err); font-weight: var(--weight-strong); }
</style>
