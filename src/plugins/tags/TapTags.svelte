<script lang="ts">
	// "Tap tags", beside "Use camera" on every scan box: press it once, then hold the phone to one tag after another. Each
	// tap goes through the box as a scan does. Only where the browser can read tags (Chrome on Android, https); elsewhere
	// there is no button.
	import Icon from '$lib/components/Icon.svelte';
	import { tapText } from '$lib/tag-number';
	import { canTap, Taps } from './nfc.ts';
	let { label, onscan }: { label: string; onscan: (raw: string) => void } = $props();
	const taps = new Taps();
	let can = $state(false), on = $state(false), words = $state('');
	$effect(() => {
		can = canTap();
		return () => taps.stop();
	});
	async function toggle() {
		if (on) {
			taps.stop();
			on = false;
			words = '';
			return;
		}
		words = 'Starting…';
		const why = await taps.start((t) => {
			words = 'Read. Hold the phone to the next tag.';
			onscan(tapText(t.number, t.link));
		}, (w) => (words = w));
		on = !why;
		words = why ?? 'Hold the back of the phone to a tag.';
	}
</script>

{#if can}
	<button type="button" class="btn quiet" aria-pressed={on} onclick={toggle}><Icon name="tap" />{on ? 'Stop tapping' : label}</button>
	{#if words}<p class="tap-words" class:on role="status">{words}</p>{/if}
{/if}

<style>
	.tap-words { flex: 1 1 100%; order: 3; margin: 0; }
	.on { font-weight: var(--weight-strong); }
</style>
