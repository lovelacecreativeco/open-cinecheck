<script lang="ts">
	// Settings → Home page: what visitors read at the main address. Every box may stay empty: its usual words show then.
	import { enhance } from '$app/forms';
	import { busy } from '$lib/busy';
	import PictureInput from '$lib/components/PictureInput.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	let { data, form } = $props();
	const h = $derived(data.home);
	const f = $derived(form as { saved?: boolean; on?: boolean; errors?: Record<string, string>; values?: Record<string, unknown> } | null);
	const e = $derived(f?.errors ?? {});
	const kept = $derived(f?.values ?? null);
	const val = (k: string, now: string) => String(kept?.[k] ?? now);
	const tick = (k: string, now: boolean) => (kept ? kept[k] === true : now);
	const steps = $derived((kept?.steps as Array<{ title: string; text: string }> | undefined) ?? h.steps);
	const off = $derived(!data.isAdmin);
	const LABELS = {
		headline: 'Headline', words: 'A line or two under it', notice: 'Notice', photo: 'Photo', photoAlt: 'What the photo shows',
		address: 'Address', phone: 'Phone', email: 'Email', step1: 'Step 1', step2: 'Step 2', step3: 'Step 3', step1text: 'Step 1, more',
		step2text: 'Step 2, more', step3text: 'Step 3, more'
	};
</script>

<svelte:head><title>Home page • {data.program.name}</title></svelte:head>

<PageHeader title="Home page" crumbs={[{ href: '/admin/settings', label: 'Settings' }]} subtitle="What visitors see at {data.origin}.{data.isAdmin ? '' : ' Only an administrator can change it.'}">
	{#snippet actions()}{#if data.live}<a class="btn quiet" href="/">Open the home page</a>{/if}{/snippet}
</PageHeader>

{#if f?.saved}<Notice tone="ok" focus><p>{#if f.on}Saved. <a href="/">See the home page</a>{:else}Saved. The home page is off: {data.origin} opens the staff sign-in.{/if}</p></Notice>{/if}
{#if data.published && !f}<Notice tone="ok" focus><p>{#if data.live}Saved. <a href="/">See the home page</a>{:else}Saved. The home page is off: {data.origin} opens the staff sign-in.{/if}</p></Notice>{/if}
{#if data.draft}
	<Notice tone="info"><p>These changes aren’t saved yet: visitors still see the page from before.</p><form method="POST" action="?/drop" class="actions"><a class="btn quiet" href="/?draft">See it</a><button class="btn quiet">Throw these changes away</button></form></Notice>
{/if}
<ErrorSummary errors={f?.errors ?? null} labels={LABELS} />

<form method="POST" action="?/save" enctype="multipart/form-data" use:enhance={busy} data-keep>
	<fieldset class="bare" disabled={off}>
		<legend class="visually-hidden">Home page</legend>
		<Card title="At the top" headingId="top-h">
			<label class="choice first" for="on"><input type="checkbox" id="on" name="on" value="yes" checked={tick('on', h.on)} /> <span>Show the home page<span class="hint">Without it, your main address opens the staff sign-in.</span></span></label>
			<Field id="headline" label="Headline" hint="Up to 80 characters. Empty: “{data.usual.headline}”." keepHint error={e.headline}>
				{#snippet control(a)}<input type="text" name="headline" value={val('headline', h.headline)} {...a} />{/snippet}
			</Field>
			<Field id="words" label="A line or two under it" hint="Empty: “{data.usual.words}”" keepHint error={e.words}>
				{#snippet control(a)}<textarea name="words" rows="2" {...a}>{val('words', h.words)}</textarea>{/snippet}
			</Field>
			<Field id="photo" label={h.photo ? 'A new photo' : 'Photo'} hint="Your counter, your gear or your people, wide rather than tall. JPEG, PNG or WebP, up to 3 MB." keepHint error={e.photo}>
				{#snippet control(a)}<PictureInput name="photo" accept="image/jpeg,image/png,image/webp" {...a} />{/snippet}
			</Field>
			{#if h.photo}
				<img class="now" src={h.photo.src} alt="Home page now" width={h.photo.w} height={h.photo.h} />
				<label class="choice" for="removePhoto"><input type="checkbox" id="removePhoto" name="removePhoto" value="yes" /> Remove this photo</label>
			{/if}
			<Field id="keep" label="Where the photo is cut, keep" hint="Screens differ in shape, so some of it is always out of sight. Keep the part with the people in it.">
				{#snippet control(a)}<select name="keep" {...a}>{#each [['top', 'The top'], ['middle', 'The middle'], ['bottom', 'The bottom']] as [v, l] (v)}<option value={v} selected={val('keep', h.keep) === v}>{l}</option>{/each}</select>{/snippet}
			</Field>
			<Field id="photoAlt" label="What the photo shows" hint="Read out to people who can’t see it." error={e.photoAlt}>
				{#snippet control(a)}<input type="text" name="photoAlt" value={val('photoAlt', h.photo?.alt ?? '')} {...a} />{/snippet}
			</Field>
			<Field id="notice" label="Notice" optional hint="A line above everything for now, like “Closed for winter break until January 6”." error={e.notice}>
				{#snippet control(a)}<textarea name="notice" rows="2" value={val('notice', h.notice)} {...a}></textarea>{/snippet}
			</Field>
		</Card>

		<Card title="Find us" headingId="find-h">
			<p class="muted">Anything left empty isn’t shown.{#if data.usual.places}{' '}While the address is empty, the page shows your shop’s locations.{/if}</p>
			<Field id="address" label="Address" hint="One line for each line of it, up to 5." error={e.address}>
				{#snippet control(a)}<textarea name="address" maxlength={1000} rows="3" {...a}>{val('address', h.address.join('\n'))}</textarea>{/snippet}
			</Field>
			<Field id="phone" label="Phone" error={e.phone}>{#snippet control(a)}<input type="text" inputmode="tel" name="phone" maxlength={80} value={val('phone', h.phone)} {...a} />{/snippet}</Field>
			<Field id="email" label="Email" error={e.email}>{#snippet control(a)}<input type="text" inputmode="email" name="email" maxlength={200} value={val('email', h.email)} {...a} />{/snippet}</Field>
		</Card>

		<Card title="How it works" headingId="how-h">
			<label class="choice" for="showSteps"><input type="checkbox" id="showSteps" name="showSteps" value="yes" checked={tick('showSteps', h.showSteps)} /> Show the three steps</label>
			<ol class="usual">{#each h.steps.length ? h.steps : data.usual.steps as s, i (i)}<li><b>{s.title}.</b> {s.text}</li>{/each}</ol>
			<Fold title="Write your own steps" open={h.steps.length > 0 || [1, 2, 3].some((i) => e[`step${i}`] || e[`step${i}text`])}>
				{#each [1, 2, 3] as i (i)}
					<div class="step">
						<Field id="step{i}" label="Step {i}" error={e[`step${i}`]}>{#snippet control(a)}<input type="text" name="step{i}" value={steps[i - 1]?.title ?? ''} {...a} />{/snippet}</Field>
						<Field id="step{i}text" label="Step {i}, more" error={e[`step${i}text`]}>{#snippet control(a)}<input type="text" name="step{i}text" value={steps[i - 1]?.text ?? ''} {...a} />{/snippet}</Field>
					</div>
				{/each}
			</Fold>
		</Card>

		<Card title="What else is on it" headingId="else-h">
			{#if data.adds.length || data.menu.length}
				<p>Your plugins add these on their own:</p>
				<ul>
					{#if data.adds.length}<li>On the page: {data.adds.join(', ')}.</li>{/if}
					{#if data.menu.length}<li>In the menu: {data.menu.join(', ')}.</li>{/if}
				</ul>
			{:else}
				<p>Plugins can add their own parts: when you are open, your gear with dates to pick, a way for customers to sign in. <a href="/admin/settings/plugins">See the plugins</a></p>
			{/if}
			{#if data.sections}
				{#if h.showGear}<input type="hidden" name="showGear" value="yes" />{/if}
			{:else}
				<label class="choice" for="showGear"><input type="checkbox" id="showGear" name="showGear" value="yes" checked={tick('showGear', h.showGear)} /> <span>Show the kinds of {data.terms.gear.toLowerCase()} you have<span class="hint">Category names and a picture of each. Never how many, or where they are.</span></span></label>
			{/if}
			{#if data.shop}
				{#if h.showList}<input type="hidden" name="showList" value="yes" />{/if}
			{:else}
				<label class="choice" for="showList"><input type="checkbox" id="showList" name="showList" value="yes" checked={tick('showList', h.showList)} /> <span>Let visitors look through all of it<span class="hint">A page at {data.origin}/gear with a search: names and pictures. Never how many, where, or who has them.</span></span></label>
			{/if}
		</Card>
		{#if data.isAdmin}<p class="actions"><button class="btn primary">Save the home page</button> <button class="btn quiet" formaction="?/draft">See it before saving</button></p>{/if}
	</fieldset>
</form>

<style>
	.bare { border: 0; margin: 0; padding: 0; min-width: 0; }
	textarea, input[type='text'] { width: 100%; max-width: 36rem; }
	.now { display: block; width: 100%; max-width: 24rem; height: auto; aspect-ratio: 16 / 9; object-fit: cover; border-radius: var(--radius); margin-bottom: var(--space-2); }
	.choice.first { margin-bottom: var(--field-gap); }
	.choice + .choice { margin-top: var(--space-3); }
	.choice .hint { display: block; margin: 0; }
	.usual { padding-left: var(--space-5); }
	.step + .step { border-top: 1px solid var(--line); padding-top: var(--space-3); }
</style>
