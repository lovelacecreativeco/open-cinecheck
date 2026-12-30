<script lang="ts">
	/**
	 * The agreement's rich editor: what you see is what borrowers read. Headings start sections, then paragraphs and
	 * lists, bold and italic. It writes the same text format into the form's textarea (`## Heading`, `- item`,
	 * `**bold**`, `*italic*`), so signatures, versions and the plain editor are unchanged. Without JavaScript the
	 * textarea is the editor. No library, no HTML strings: pasted content arrives as plain text (CSP holds).
	 */
	import { onMount, tick } from 'svelte';
	import { blocksFromPage, blocksOf, fillPage, textOf } from './doc';
	import { page } from '$app/state';
	import { lower } from '$lib/terms';
	const who = $derived(lower((page.data as { terms?: { borrower?: string } }).terms?.borrower || 'borrower'));
	/** The id of the form's textarea, which stays the field the form posts. */
	let { for: id }: { for: string } = $props();
	const textarea = () => document.getElementById(id) as HTMLTextAreaElement | null;
	let root: HTMLDivElement | undefined = $state();
	let raw = $state(false);
	let ready = $state(false);

	function sync() {
		const t = textarea();
		if (t && root) t.value = textOf(blocksFromPage(root));
	}
	function load() {
		const t = textarea();
		if (t && root) fillPage(root, blocksOf(t.value));
	}
	onMount(() => {
		ready = true;
		// The editor box exists once `ready` has drawn it.
		void tick().then(load);
		const f = textarea()?.closest('.field');
		f?.classList.add('rt-hidden');
		return () => f?.classList.remove('rt-hidden');
	});
	function cmd(name: string, value?: string) {
		root?.focus();
		document.execCommand(name, false, value);
		sync();
	}
	function block(tag: 'h3' | 'p') {
		// Inside a list, a heading or paragraph first leaves the list.
		const li = window.getSelection()?.anchorNode?.parentElement?.closest('li');
		if (li) document.execCommand('insertUnorderedList');
		cmd('formatBlock', tag);
	}
	function paste(e: ClipboardEvent) {
		e.preventDefault();
		const text = e.clipboardData?.getData('text/plain') ?? '';
		document.execCommand('insertText', false, text);
		sync();
	}
	function keys(e: KeyboardEvent) {
		if (!(e.metaKey || e.ctrlKey)) return;
		if (e.key === 'b') { e.preventDefault(); cmd('bold'); }
		if (e.key === 'i') { e.preventDefault(); cmd('italic'); }
	}
	function toggleRaw() {
		const t = textarea();
		if (!t) return;
		if (raw) load();
		else sync();
		raw = !raw;
		t.closest('.field')?.classList.toggle('rt-hidden', !raw);
	}
	const keep = (e: MouseEvent) => e.preventDefault(); // toolbar presses keep the selection in the editor
</script>

{#if ready}
	<div class="rt">
		{#if !raw}<p class="rt-label" id="rt-label">Sections</p>{/if}
		<div class="rt-bar" role="toolbar" aria-label="Formatting" hidden={raw}>
			<button type="button" class="btn quiet small" onmousedown={keep} onclick={() => block('h3')}>Section heading</button>
			<button type="button" class="btn quiet small" onmousedown={keep} onclick={() => block('p')}>Paragraph</button>
			<button type="button" class="btn quiet small" onmousedown={keep} onclick={() => cmd('insertUnorderedList')}>List</button>
			<button type="button" class="btn quiet small" onmousedown={keep} onclick={() => cmd('bold')} aria-keyshortcuts="Control+B Meta+B"><strong>Bold</strong></button>
			<button type="button" class="btn quiet small" onmousedown={keep} onclick={() => cmd('italic')} aria-keyshortcuts="Control+I Meta+I"><em>Italic</em></button>
		</div>
		<div
			bind:this={root}
			class="rt-page"
			hidden={raw}
			contenteditable="true"
			role="textbox"
			tabindex="0"
			aria-multiline="true"
			aria-labelledby="rt-label"
			aria-describedby="rt-help"
			oninput={sync}
			onblur={sync}
			onpaste={paste}
			onkeydown={keys}
		></div>
		<p class="hint" id="rt-help">Each section heading is one tick for the {who}. Bold and italic show on the sign page too.</p>
		<p><button type="button" class="text-btn" onclick={toggleRaw}>{raw ? 'Back to the formatted editor' : 'Edit as plain text'}</button></p>
	</div>
{/if}

<style>
	.rt-bar { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-bottom: var(--space-2); }
	.rt-bar[hidden], .rt-page[hidden] { display: none; }
	.rt-page { min-height: 16rem; max-height: 32rem; overflow-y: auto; padding: var(--space-4); border: 1px solid var(--line-strong); border-radius: var(--radius-input); background: var(--field); color: var(--text); }
	.rt-page:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
	.rt-page :global(h3) { font-size: var(--text-lg); margin: var(--space-4) 0 var(--space-2); }
	.rt-page :global(h3:first-child) { margin-top: 0; }
	.rt-page :global(p) { margin: 0 0 var(--space-3); }
	.rt-page :global(ul) { margin: 0 0 var(--space-3); padding-left: var(--space-6); }
	:global(.field.rt-hidden) { display: none; }
	.rt-label { font-weight: var(--weight-semibold); margin: 0 0 var(--space-2); }
</style>
