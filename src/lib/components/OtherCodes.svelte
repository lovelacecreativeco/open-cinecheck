<!-- @component
The other codes of an item or a kit, each with what it is when it is the number in a tag. A long number breaks
inside, so it never widens a phone's page. With none it says "Not set".

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `codes` | `Array<Pick<GearCode, 'code' \| 'kind'>>` | required | The codes and their kinds. |

It takes no snippets.

```svelte
<OtherCodes codes={[{ code: '04A2245B6C1D80', kind: 'nfc' }]} />
```
-->
<script lang="ts">
	import type { GearCode } from '$lib/plugin-api';
	let { codes }: { codes: Array<Pick<GearCode, 'code' | 'kind'>> } = $props();
	const WORDS = { '': '', nfc: 'NFC tag', rfid: 'RFID tag' };
</script>

{#if codes.length}<ul class="codes">{#each codes as c (c.code)}<li><span class="mono">{c.code}</span>{#if c.kind}{' '}<span class="pill">{WORDS[c.kind]}</span>{/if}</li>{/each}</ul>{:else}Not set{/if}

<style>
	.codes { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-1); }
	.mono { overflow-wrap: anywhere; }
</style>
