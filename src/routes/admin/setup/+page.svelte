<script lang="ts">
	import ZoneSelect from '$lib/components/ZoneSelect.svelte';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Field from '$lib/components/ui/Field.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import { audienceOf } from '$lib/templates';
	let { data, form } = $props();
	const e = $derived(form?.errors ?? {}) as Record<string, string>;
	const v = $derived(
		form?.values
			?? { name: '', template: 'high_school', staffName: '', email: '', timeZone: undefined as string | undefined, sample: false, sampleGear: false, goals: undefined as string[] | undefined, set: '', roles: [] as string[], second: '' }
	);

	// The template, the ticks and the name drive the preview beside the form. With JavaScript it follows each change;
	// without it, it shows what the page was loaded (or sent back) with, and the form works the same.
	// svelte-ignore state_referenced_locally
	let chosen = $state(form?.values?.template || 'high_school');
	// svelte-ignore state_referenced_locally
	let ticked = $state<string[]>(form?.values?.goals ?? []);
	// svelte-ignore state_referenced_locally
	let named = $state(form?.values?.name ?? '');
	const tpl = $derived(data.templates.find((t) => t.key === chosen) ?? data.templates[0]);
	const shop = $derived(chosen === 'rental');
	const what = $derived(shop ? 'shop' : 'program');
	// svelte-ignore state_referenced_locally
	let set = $state(form?.values?.set ?? '');
	// Only what this kind of place usually wants is out; the rest folds under it, open when something in it is chosen.
	const kind = $derived(audienceOf(chosen));
	// What the chosen set already brings, and what a rental house always starts with.
	const brought = $derived([...(data.sets.find((s) => s.id === set)?.goals ?? []), ...(shop ? ['pricing'] : [])]);
	const has = (id: string) => ticked.includes(id) || brought.includes(id);
	const goals = $derived({ first: data.goals.filter((g) => tpl.goals.includes(g.id)), rest: data.goals.filter((g) => !tpl.goals.includes(g.id)) });
	const sets = $derived({ first: data.sets.filter((s) => s.kind === kind), rest: data.sets.filter((s) => s.kind !== kind) });
	let opened = $state(false);
	const inFold = $derived(goals.rest.some((g) => has(g.id)) || sets.rest.some((s) => s.id === set));
	const extra = $derived(data.goals.filter((g) => has(g.id)).flatMap((g) => g.menu));
	const roles = $derived(data.roles.filter((x) => x.name !== tpl.terms.staff));
	const groups = [
		{ title: 'Schools', keys: ['high_school', 'college', 'theater', 'music'] },
		{ title: 'Businesses', keys: ['rental'] },
		{ title: 'Everyone else', keys: ['library', 'empty'] }
	];
</script>

<svelte:head><title>Set up Open CineCheck</title></svelte:head>

<div class="onboard">
	<div class="onboard-form">
		<p class="eyebrow">First run</p>
		<h1>Set up your {what}</h1>
		<p class="lede">Five questions. Everything here can be changed later in Settings.</p>

		<ErrorSummary errors={form?.errors} labels={{ name: shop ? 'Shop name' : 'Program name', 'template-high_school': 'What your team does', staffName: 'Your name', email: 'Email', password: 'Password' }} />

		<form method="POST" use:enhance={busy}>
			<fieldset class="step" aria-describedby={e['template-high_school'] ? 'template-error' : undefined}>
				<legend><span class="num" aria-hidden="true">1</span>What does your team do?</legend>
				<p class="hint">Sets the words people see, and a few starter categories and models.</p>
				{#each groups as g (g.title)}
					<p class="group">{g.title}</p>
					<div class="cards">
						{#each data.templates.filter((t) => g.keys.includes(t.key)) as t (t.key)}
							<label class="card-choice" for="template-{t.key}">
								<input type="radio" id="template-{t.key}" name="template" value={t.key} defaultChecked={v.template ? v.template === t.key : t.key === 'high_school'} onchange={() => (chosen = t.key)} />
								<span><b>{t.label}</b><span class="muted">{t.hint}</span></span>
							</label>
						{/each}
					</div>
					{#if g.keys.includes('rental')}
						<!-- Without JavaScript the tick always shows here, under Rental house; with it, only once that is chosen. -->
						<label class="check sample" class:js-hidden={!shop} for="sample">
							<input type="checkbox" id="sample" name="sample" value="yes" defaultChecked={v.sample === true} />
							<span><b>Start with sample gear, one company and one open invoice</b><span class="muted">Rental house only. Installs Pricing and invoices, CRM and Storefront and adds a rental going out today to try them on. Home has a button to remove it all.</span></span>
						</label>
					{/if}
				{/each}
				<label class="check sample" class:js-hidden={shop || !tpl.models.length} for="sample_gear">
					<input type="checkbox" id="sample_gear" name="sample_gear" value="yes" defaultChecked={v.sampleGear === true} />
					<span><b>Start with a few sample items to try</b><span class="muted">Labeled items of the starter models and one {tpl.terms.booking.toLowerCase()} going out today. Remove them from Home with one press.</span></span>
				</label>
				{#if e['template-high_school']}<p class="error-text" id="template-error">{e['template-high_school']}</p>{/if}
			</fieldset>

			<fieldset class="step">
				<legend><span class="num" aria-hidden="true">2</span>What do you want to do?</legend>
				<p class="hint">Each choice turns on plugins, so their pages are in the menu from the start. Not sure? Keep the basics: Settings → Plugins adds any of these later.</p>
				{#snippet setCard(s: (typeof data.sets)[number])}
					<label class="card-choice" for="set-{s.id}">
						<input type="radio" id="set-{s.id}" name="set" value={s.id} checked={set === s.id} onchange={() => (set = s.id)} />
						<span><b>{s.name} set</b><span class="muted">{s.line} Always with the basics.</span></span>
					</label>
				{/snippet}
				{#snippet goalCard(g: (typeof data.goals)[number])}
					{@const brings = brought.includes(g.id)}
					<label class="card-choice" class:brings for="goal-{g.id}">
						<input type="checkbox" id="goal-{g.id}" name="goals" value={g.id} checked={has(g.id)} disabled={brings} onchange={(ev) => (ticked = ev.currentTarget.checked ? [...ticked, g.id] : ticked.filter((x) => x !== g.id))} />
						<span><b>{g.label}{#if brings}{' '}<span class="pill">{shop && g.id === 'pricing' ? 'Always in a rental house' : 'In the set'}</span>{/if}</b><span class="muted">{g.hint}</span></span>
					</label>
				{/snippet}
				<p class="group" id="sets-h">Start with</p>
				<div class="cards" role="radiogroup" aria-labelledby="sets-h">
					<label class="card-choice" for="set-none">
						<input type="radio" id="set-none" name="set" value="" checked={!set} onchange={() => (set = '')} />
						<span><b>The basics</b><span class="muted">The catalog, bookings, checkout and return, labels, spreadsheets, locations and what gear is worth.</span></span>
					</label>
					{#each sets.first as s (s.id)}{@render setCard(s)}{/each}
				</div>
				<p class="group">And anything else</p>
				<div class="cards">{#each goals.first as g (g.id)}{@render goalCard(g)}{/each}</div>
				<details class="more" id="more-goals" open={inFold || opened} ontoggle={(ev) => (opened = (ev.currentTarget as HTMLDetailsElement).open)}>
					<summary>More, usually for {kind === 'school' ? 'rental houses' : kind === 'rental' ? 'schools' : 'schools and rental houses'}</summary>
					<div class="cards" role="radiogroup" aria-label="Other sets">{#each sets.rest as s (s.id)}{@render setCard(s)}{/each}</div>
					<div class="cards">{#each goals.rest as g (g.id)}{@render goalCard(g)}{/each}</div>
				</details>
			</fieldset>

			<section class="step" aria-labelledby="s3-h">
				<h2 id="s3-h"><span class="num" aria-hidden="true">3</span>Your {what}</h2>
				<Field id="name" label={shop ? 'Shop name' : 'Program name'} hint="Shown at the top of every page." error={e.name}>
					{#snippet control(a)}<input type="text" name="name" maxlength="80" {...a} defaultValue={v.name} oninput={(ev) => (named = ev.currentTarget.value)} autocomplete="organization" required />{/snippet}
				</Field>
				<Field id="time_zone" label="Time zone" hint="Pick-up and return times are shown and read in this zone.">
					{#snippet control(a)}<ZoneSelect id="time_zone" value={v.timeZone ?? data.timeZone} guess={!v.timeZone} attrs={a} />{/snippet}
				</Field>
			</section>

			<section class="step" aria-labelledby="s4-h">
				<h2 id="s4-h"><span class="num" aria-hidden="true">4</span>Your account</h2>
				<p class="hint">You’ll be the administrator. You run the counter. {kind === 'rental' ? 'Customers' : kind === 'school' ? 'Students' : 'Borrowers'} don’t sign in.</p>
				<Field id="staffName" label="Your name" error={e.staffName}>
					{#snippet control(a)}<input type="text" name="staffName" maxlength="80" {...a} defaultValue={v.staffName} autocomplete="name" required />{/snippet}
				</Field>
				<Field id="email" label="Email" error={e.email}>
					{#snippet control(a)}<input type="email" name="email" maxlength="120" {...a} defaultValue={v.email} autocomplete="username" required />{/snippet}
				</Field>
				<Field id="password" label="Password" hint="At least 10 characters." error={e.password}>
					{#snippet control(a)}<input type="password" name="password" {...a} autocomplete="new-password" minlength="10" required />{/snippet}
				</Field>
			</section>

			<fieldset class="step">
				<legend><span class="num" aria-hidden="true">5</span>Who works with you?</legend>
				<p class="hint">Tick the roles you want to give people later. Each is ready to use, and yours to change. Just you? Leave them all.</p>
				{#snippet roleCard(x: (typeof data.roles)[number])}
					<label class="card-choice" for="role-{x.key}"><input type="checkbox" id="role-{x.key}" name="roles" value={x.key} defaultChecked={(v.roles ?? []).includes(x.key)} aria-labelledby="role-{x.key}-n" aria-describedby="role-{x.key}-h" /><span><b id="role-{x.key}-n">{x.name}</b><span class="muted" id="role-{x.key}-h">{x.line}</span></span></label>
				{/snippet}
				<div class="cards">{#each roles.filter((x) => x.kinds.includes(kind)) as x (x.key)}{@render roleCard(x)}{/each}</div>
				<details class="more"><summary>Roles for other kinds of places</summary><div class="cards">{#each roles.filter((x) => !x.kinds.includes(kind)) as x (x.key)}{@render roleCard(x)}{/each}</div></details>
				{#if data.canSecond}
					<Field id="second" label="Who needs a second step to sign in?" hint="A passkey, or a code from an app on their phone, besides the password. Change it any day under Settings, Roles.">
						{#snippet control(a)}<select name="second" {...a}>
							<option value="" selected={!v.second}>Nobody has to</option>
							<option value="admins" selected={v.second === 'admins'}>Administrators, like you</option>
							<option value="managers" selected={v.second === 'managers'}>Administrators and managers</option>
							<option value="everyone" selected={v.second === 'everyone'}>Everybody</option>
						</select>{/snippet}
					</Field>
				{/if}
			</fieldset>
			<button class="btn go">Create my {what}</button>
		</form>
	</div>

	<!-- A picture of the app this makes, for looking only: the words, menu and starter models of the choices so far. -->
	<aside class="onboard-preview" aria-label="Preview of your {what}">
		<div class="mock" aria-hidden="true">
			<div class="mock-side">
				<div class="mock-brand"><span class="mock-mark">{(named.trim() || tpl.label).charAt(0).toUpperCase()}</span><span class="mock-name">{named.trim() || `Your ${what}`}</span></div>
				<ul>
					<li>Home</li>
					<li>{tpl.terms.bookings}</li>
					<li class="on">{tpl.terms.gear}</li>
					<li>{tpl.terms.borrowers}</li>
					{#each extra as m (m)}<li class="new">{m}</li>{/each}
					<li>Settings</li>
				</ul>
			</div>
			<div class="mock-main">
				<p class="mock-h">{tpl.terms.gear}</p>
				{#if tpl.models.length}
					<table>
						<thead><tr><th>Model</th><th>Category</th></tr></thead>
						<tbody>{#each tpl.models as m (m.name)}<tr><td>{m.name}</td><td>{m.category}</td></tr>{/each}</tbody>
					</table>
				{:else}
					<p class="mock-empty">Nothing yet. Import your list, or add models one at a time.</p>
				{/if}
			</div>
		</div>
		<p class="hint preview-note">{tpl.terms.borrowers} borrow from your {tpl.terms.room.toLowerCase()}.{#if extra.length}{' '}New in the menu: {extra.join(', ')}.{/if}</p>
	</aside>
</div>

<style>
	.onboard { display: grid; gap: var(--space-6); align-items: start; max-width: 76rem; }
	@media (min-width: 64rem) {
		.onboard { grid-template-columns: minmax(0, 1fr) minmax(0, 0.9fr); }
		.onboard-preview { position: sticky; top: var(--space-5); }
	}
	@media (max-width: 63.99rem) { .onboard-preview { display: none; } }
	.onboard-form { max-width: 42rem; }
	.onboard-form h1 { margin: 0 0 var(--space-2); }
	.eyebrow { margin: 0 0 var(--space-1); font-size: var(--text-meta); color: var(--muted); font-weight: var(--w-emph); }
	.lede { margin: 0 0 var(--space-5); color: var(--muted); font-size: var(--text-lg); }
	.step { border: 0; padding: 0; margin: 0 0 var(--space-6); }
	.step legend, .step h2 { display: flex; align-items: center; gap: var(--space-2); font-size: var(--text-h3); font-weight: var(--w-head); margin: 0 0 var(--space-1); padding: 0; }
	.num { display: inline-grid; place-items: center; width: 1.6rem; height: 1.6rem; border-radius: 50%; background: var(--accent-tint); color: var(--accent-ink); font-size: var(--text-sm); flex: none; }
	.group { margin: var(--space-4) 0 var(--space-2); font-size: var(--text-xs); font-weight: var(--weight-semibold); color: var(--muted); }
	.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr)); gap: var(--space-2); }
	.step > .cards { margin-top: var(--space-3); }
	.card-choice { display: flex; gap: var(--space-3); align-items: flex-start; padding: var(--space-3); min-height: var(--target); border: 1px solid var(--line); border-radius: var(--radius); background: var(--panel); cursor: pointer; font-weight: var(--weight-regular); transition: background-color var(--fast) var(--ease), border-color var(--fast) var(--ease); }
	.card-choice:hover { border-color: var(--line-strong); }
	.card-choice:has(input:checked) { background: var(--accent-tint); border-color: var(--accent-ink); }
	.card-choice:has(input:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
	.card-choice input { width: 20px; height: 20px; margin-top: 2px; flex: none; accent-color: var(--btn); }
	.card-choice.brings { cursor: default; }
	.more { margin-top: var(--space-4); }
	.more > summary { padding: var(--space-2) 0; width: fit-content; cursor: pointer; color: var(--accent-ink); font-weight: var(--w-emph); }
	.more .cards + .cards { margin-top: var(--space-2); }
	.card-choice > span { display: grid; gap: var(--space-1); }
	.card-choice b { font-weight: var(--w-emph); }
	.card-choice .muted { font-size: var(--text-sm); }
	.sample { margin: var(--space-2) 0 0; display: flex; gap: var(--space-2); align-items: flex-start; }
	.sample > span { display: grid; gap: var(--space-1); }
	:global(.js) .sample.js-hidden { display: none; }
	.go { min-width: 14rem; }

	.mock { display: grid; grid-template-columns: 11rem 1fr; min-height: 26rem; border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--panel); box-shadow: var(--shadow-2); overflow: hidden; font-size: var(--text-sm); }
	.mock-side { background: var(--canvas); border-right: 1px solid var(--line); padding: var(--space-3); }
	.mock-brand { display: flex; align-items: center; gap: var(--space-2); margin-bottom: var(--space-4); min-width: 0; }
	.mock-mark { display: inline-grid; place-items: center; width: 1.75rem; height: 1.75rem; border-radius: var(--radius-sm); background: var(--accent); color: var(--on-accent); font-weight: var(--w-head); flex: none; }
	.mock-name { font-weight: var(--w-emph); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.mock-side ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
	.mock-side li { padding: var(--space-1) var(--space-2); border-radius: var(--radius-sm); color: var(--muted); }
	.mock-side li.on { background: var(--panel); color: var(--text); font-weight: var(--w-emph); box-shadow: var(--shadow-1); }
	.mock-side li.new { color: var(--accent-ink); }
	.mock-main { padding: var(--space-4); min-width: 0; }
	.mock-h { margin: 0 0 var(--space-3); font-size: var(--text-lg); font-weight: var(--w-head); }
	.mock table { width: 100%; border-collapse: collapse; }
	.mock th { text-align: left; font-size: var(--text-xs); color: var(--muted); font-weight: var(--weight-semibold); padding: var(--space-1) 0; border-bottom: 1px solid var(--line); }
	.mock td { padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	.mock td + td, .mock th + th { padding-left: var(--space-3); color: var(--muted); }
	.mock-empty { color: var(--muted); }
	.preview-note { margin-top: var(--space-3); }
</style>
