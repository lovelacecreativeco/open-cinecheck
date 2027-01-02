<script lang="ts">
	import { GEAR_WORDS } from '$lib/terms';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Field from '$lib/components/ui/Field.svelte';
	import ZoneSelect from '$lib/components/ZoneSelect.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	let { data, form } = $props();
	const s = $derived(data.settings);
	const e = $derived((form?.errors ?? {}) as Record<string, string>);
	const tv = $derived(s.terms as unknown as Record<string, string>);
	const shop = $derived(data.shop);
</script>

<svelte:head><title>General • Settings • {data.program.name}</title></svelte:head>

<PageHeader title="General" crumbs={[{ href: '/admin/settings', label: 'Settings' }]} subtitle="Your {shop ? 'shop' : 'program'}’s name, logo, words and time zone.{data.isAdmin ? '' : ' Only an administrator can change them.'}" />

<Card title="Name and logo" headingId="look-h">
	{#if form?.which === 'program' && form.saved}<Notice tone="ok" focus>Saved. It is on every page now.</Notice>{/if}
	{#if form?.which === 'program'}<ErrorSummary errors={form.errors} labels={{ name: shop ? 'Shop name' : 'Program name', logo: 'Logo' }} />{/if}
	<form method="POST" action="?/program" enctype="multipart/form-data" use:enhance={busy} data-keep>
		<Field id="name" label={shop ? 'Shop name' : 'Program name'} error={form?.which === 'program' ? e.name : null}>
			{#snippet control(a)}<input type="text" name="name" maxlength="80" {...a} defaultValue={s.name} required disabled={!data.isAdmin} />{/snippet}
		</Field>
		<Field id="logo" label="Logo" hint="PNG, JPEG or WebP, under 300 KB. Shown at the top left." error={form?.which === 'program' ? e.logo : null}>
			{#snippet control(a)}<input type="file" name="logo" accept="image/png,image/jpeg,image/webp" {...a} disabled={!data.isAdmin} />{/snippet}
		</Field>
		{#if s.hasLogo}
			<p><img src="/logo?v={data.program.look}" alt="Your current logo" class="current-logo" /></p>
			<label class="choice" for="remove_logo"><input type="checkbox" id="remove_logo" name="remove_logo" value="yes" disabled={!data.isAdmin} /> Remove the logo</label>
		{/if}
		<Field id="logo_alt" label="What the logo says" hint="Read aloud by screen readers. Leave blank if the logo is only your program’s name.">
			{#snippet control(a)}<input type="text" name="logo_alt" maxlength="120" {...a} defaultValue={s.logoAlt} disabled={!data.isAdmin} />{/snippet}
		</Field>
		<Field id="time_zone" label="Time zone" hint="Pick-up and return times are shown and read in this zone, whatever the computer showing the page is set to.">
			{#snippet control(a)}<ZoneSelect id="time_zone" value={s.timeZone} attrs={a} disabled={!data.isAdmin} />{/snippet}
		</Field>
		{#if data.isAdmin}<button class="btn">Save</button>{/if}
	</form>
</Card>

<Card title="Words" headingId="words-h">
	<p class="hint">What your program calls people and places. Used everywhere in the app.</p>
	{#if form?.which === 'terms' && form.saved}<Notice tone="ok" focus>Saved.</Notice>{/if}
	<form method="POST" action="?/terms" use:enhance={busy} data-keep>
		<div class="fields-grid">
			{#each data.termKeys as k (k)}
				<Field id="term-{k}" label={data.termLabels[k as keyof typeof data.termLabels]}>
					{#snippet control(a)}<input type="text" name={k} {...a} defaultValue={tv[k]} maxlength="40" disabled={!data.isAdmin} list={k === 'gear' ? 'gear-words' : undefined} />{/snippet}
				</Field>
			{/each}
		</div>
		<datalist id="gear-words">{#each GEAR_WORDS as w (w)}<option value={w}></option>{/each}</datalist>
		{#if data.isAdmin}<button class="btn quiet">Save words</button>{/if}
	</form>
</Card>

<style>
	.fields-grid { align-items: end; }
	.current-logo { max-height: 3.75rem; max-width: 12.5rem; background: light-dark(var(--quiet), var(--photo-bg)); padding: var(--space-1); border-radius: var(--radius-sm); }
</style>

