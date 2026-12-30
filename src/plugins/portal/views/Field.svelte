<script lang="ts">
	// A labeled box with its hint and its mistake.
	import { described } from '$lib/text';
	import { formAnswer } from '$lib/form-answer';
	import type { PortalAnswer } from '../index.ts';
	import type { FullAutoFill } from 'svelte/elements';
	let { form, of, name, label, type, hint, auto, value = '', optional = false, required = false }: { form: PortalAnswer; of: string; name: string; label: string; type: string; hint?: string; auto?: FullAutoFill; value?: string; optional?: boolean; required?: boolean } = $props();
	const { errs, val } = formAnswer(() => form);
	const e = $derived(errs(of)?.[name]);
</script>

<div class="field">
	<label for={name}>{label}{#if optional}{' '}<span class="muted">(optional)</span>{/if}</label>
	{#if hint}<p class="hint" id="{name}-hint">{hint}</p>{/if}
	<input id={name} {name} {type} autocomplete={auto ?? 'off'} value={val(of, name, value)} required={required || undefined} aria-invalid={e ? 'true' : undefined} aria-describedby={described(hint && `${name}-hint`, e && `${name}-error`)} />
	{#if e}<p class="error-text" id="{name}-error">{e}</p>{/if}
</div>
