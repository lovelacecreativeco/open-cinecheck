<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { page } from '$app/state';
	import { busy } from '$lib/busy';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import { siteWords } from '$lib/terms';
	let { data, form } = $props();
	/** Permission names in the site's words: "See and edit students" at a school, "customers" at a rental house. */
	const sw = (t: string) => siteWords(t, data.terms ?? {});
	type F = { which?: string; id?: number | null; errors?: Record<string, string>; values?: { name: string; perms: string[] }; message?: string; saved?: boolean } | null;
	const f = $derived(form as F);
	const errs = $derived(f?.which === 'save' ? (f.errors ?? {}) : {});
	// What the form shows: what was typed after a refusal, else the role being changed, else nothing ticked.
	const editing = $derived(data.editing);
	const name = $derived(f?.which === 'save' ? (f.values?.name ?? '') : (editing?.name ?? ''));
	const held = $derived(new Set(f?.which === 'save' ? (f.values?.perms ?? []) : (editing?.permissions ?? [])));
	const savedId = $derived(Number(page.url.searchParams.get('saved')) || 0);
	const formId = $derived(editing ? `edit-${editing.id}` : 'new');
	const GENERIC = new Set(['Open its pages.', 'Its administrator pages and actions.']);
	// Only what this person holds can be ticked (null: an administrator, who may give everything).
	const mayGive = (key: string) => data.canGive === null || data.canGive.includes(key);
</script>

<svelte:head><title>Roles • {data.program.name}</title></svelte:head>

<PageHeader title="Roles" crumbs={[{ href: '/admin/settings', label: 'Settings' }]}>
	{#snippet sub()}What each person who runs the counter may do. Choose someone’s role under Settings → People who run the counter.{/snippet}
</PageHeader>

{#if savedId}<Notice tone="ok" focus><p>Role saved. People with it get the change on their next page.</p></Notice>{/if}
{#if data.refusedEdit}<Notice tone="error" focus><p>That role can do things you can’t, so only an administrator can change it.</p></Notice>{/if}
{#if data.canGive !== null}<Notice tone="info"><p>You can only give a role what you can do yourself, and only an administrator can make someone an administrator.</p></Notice>{/if}
{#if f?.which === 'remove' || f?.which === 'ready' || f?.which === 'second'}<Notice tone={f.saved ? 'ok' : 'error'} focus><p>{f.message}</p></Notice>{/if}

<Card title="Built in" headingId="builtin-h">
	<ul class="plain roles">
		<li><strong>Administrator</strong> <span class="muted">• everything, always ({data.total} of {data.total}) • {data.admins} {data.admins === 1 ? 'person' : 'people'}</span>
			<p class="hint">Can’t be changed. There is always at least one administrator: the last one can’t be given another role or removed.</p></li>
		<li><strong>{data.terms.staff}</strong> <span class="muted">• everything but settings, staff and each plugin’s administrator pages ({data.staffKeys} of {data.total}) • {data.plain} {data.plain === 1 ? 'person' : 'people'}</span></li>
	</ul>
</Card>

<!-- Your own roles, once there are any: before that, Make a role below says what one is for. -->
{#if data.roles.length}
<Card title="Your roles" headingId="mine-h">
		<ul class="plain roles">
			{#each data.roles as r (r.id)}
				<li id="role-{r.id}">
					<strong>{r.name}</strong> <span class="muted">• {r.permissions.length} {r.permissions.length === 1 ? 'permission' : 'permissions'} • {r.people} {r.people === 1 ? 'person' : 'people'}{r.second ? ' • needs a second step' : ''}</span>
					{#if r.later.length}<details class="later"><summary>Also ready for {r.later.length === 1 ? 'a plugin' : `${r.later.length} plugins`} you haven’t installed</summary><p class="hint">{r.later.join(', ')}. Install one, and this role has its pages.</p></details>{/if}
					{#if !r.mine}<p class="hint">It can do things you can’t, so only an administrator can change or remove it.</p>{/if}
					{#if r.mine}<div class="acts">
						<a class="btn quiet small" href="/admin/settings/roles?edit={r.id}#form-h">Change {r.name}</a>
						<form method="POST" action="?/remove" use:enhance={busy} class="remove">
							<input type="hidden" name="id" value={r.id} />
							<label class="choice" for="sure-{r.id}"><input type="checkbox" id="sure-{r.id}" name="sure" value="yes" required /> Yes, remove this role</label>
							<button class="btn quiet danger">Remove {r.name}</button>
						</form>
					</div>{/if}
				</li>
			{/each}
		</ul>
</Card>
{/if}

{#if data.ready.first.length || data.ready.rest.length}
	<Card title="Ready-made roles" headingId="ready-h">
		<p class="hint">Start from these and change them as you like. Nobody gets one until you give it to them, under Settings → People.</p>
		<details class="plugins" open={!data.roles.length}><summary>See them all ({data.ready.first.length + data.ready.rest.length})</summary>
		<form method="POST" action="?/ready" use:enhance={busy}>
			{#snippet pick(list: typeof data.ready.first)}
				{#each list as x (x.key)}
					<label class="check ready" for="ready-{x.key}"><input type="checkbox" id="ready-{x.key}" name="role" value={x.key} aria-labelledby="ready-{x.key}-n" aria-describedby="ready-{x.key}-h" /><span><b id="ready-{x.key}-n">{x.name}</b><span class="muted" id="ready-{x.key}-h">{sw(x.line)}</span></span></label>
				{/each}
			{/snippet}
			{@render pick(data.ready.first)}
			{#if data.ready.rest.length}<details class="plugins"><summary>Roles for other kinds of places ({data.ready.rest.length})</summary>{@render pick(data.ready.rest)}</details>{/if}
			<button class="btn quiet">Add the ticked roles</button>
		</form></details>
	</Card>
{/if}

<Card title="Second step at sign-in" headingId="second-h">
	<p>Tick who needs more than a password to sign in: a passkey, or a code from an app on their phone. You decide, and can change it any day. Anybody can add one for themselves on Your account.</p>
	{#if !data.second.mayChange}<p class="hint">Only an administrator can change this.</p>{/if}
	{#if data.second.problem}<Notice tone="info"><p>{data.second.problem}</p></Notice>{/if}
	<form method="POST" action="?/second" use:enhance={busy} data-keep>
		<fieldset class="group" disabled={!data.second.mayChange}>
			<legend>Who needs one</legend>
			<label class="check" for="second-admin"><input type="checkbox" id="second-admin" name="who" value="admin" defaultChecked={data.second.admin} /> Administrator</label>
			<label class="check" for="second-staff"><input type="checkbox" id="second-staff" name="who" value="staff" defaultChecked={data.second.staff} /> {data.terms.staff}</label>
			{#each data.roles as r (r.id)}<label class="check" for="second-{r.id}"><input type="checkbox" id="second-{r.id}" name="who" value="r{r.id}" defaultChecked={r.second} /> {r.name}</label>{/each}
		</fieldset>
		<fieldset class="group" disabled={!data.second.mayChange}>
			<legend>How</legend>
			<label class="check" for="second-sso"><input type="checkbox" id="second-sso" name="sso" value="yes" defaultChecked={data.second.sso} aria-describedby="second-sso-h" /> Signing in with Google or Microsoft is enough by itself</label>
			<p class="hint perm-hint" id="second-sso-h">Tick it when your Google or Microsoft accounts ask for a second step themselves.</p>
			<label class="check" for="second-now"><input type="checkbox" id="second-now" name="now" value="yes" aria-describedby="second-now-h" /> Sign out those who have none yet</label>
			<p class="hint perm-hint" id="second-now-h">Otherwise they set one up the next time they sign in, which can be a week from now.</p>
		</fieldset>
		{#if data.second.mayChange}<button class="btn quiet">Save</button>{/if}
	</form>
</Card>

{#snippet permSet(g: (typeof data.groups)[number])}
	<fieldset class="group">
		<legend>{sw(g.name)}</legend>
		{#each g.items.filter((p) => mayGive(p.key)) as p (p.key)}
			{@const hint = p.hint && !GENERIC.has(p.hint) ? p.hint : ''}
			<label class="check" for="perm-{p.key}">
				<input type="checkbox" id="perm-{p.key}" name="perm" value={p.key} defaultChecked={held.has(p.key)} aria-describedby={hint ? `perm-${p.key}-hint` : undefined} />
				{sw(p.label)}{#if p.admin}<span class="muted" aria-hidden="true">*</span><span class="sr-only">{' '}(administrators’ by default)</span>{/if}
			</label>
			{#if hint}<p class="hint perm-hint" id="perm-{p.key}-hint">{sw(hint)}</p>{/if}
		{/each}
	</fieldset>
{/snippet}

<Card title={editing ? `Change ${editing.name}` : 'Make a role'} headingId="form-h">
	{#if !data.roles.length && !editing}<p class="hint">A role is a set of things someone may do, like “Counter only” for people who check gear out and in and nothing more.</p>{/if}
	<ErrorSummary errors={errs} labels={{ name: 'Name', permissions: 'What this role may do' }} />
	{#key formId + (f?.which ?? '')}
		<form method="POST" action="?/save" use:enhance={busy}>
			{#if editing}<input type="hidden" name="id" value={editing.id} />{/if}
			<Field id="name" label="Name" hint="Like “Counter only”." error={errs.name}>
				{#snippet control(a)}<input type="text" name="name" {...a} defaultValue={name} maxlength="40" autocomplete="off" />{/snippet}
			</Field>
			<Field id="permissions" legend="What this role may do" hint="Tick each thing. Anything not ticked is refused, and its menu links are hidden. Those with a * only administrators have unless a role gives them." error={errs.permissions}>
				{#each data.groups.filter((g) => g.core && g.items.some((p) => mayGive(p.key))) as g (g.name)}{@render permSet(g)}{/each}
				{@const plugins = data.groups.filter((g) => !g.core && g.items.some((p) => mayGive(p.key)))}
				{#if plugins.length}
					<!-- Each installed plugin's two ticks, folded: open when this role already holds one, or after a refused save. -->
					<details class="plugins" open={!!errs.permissions || plugins.some((g) => g.items.some((p) => held.has(p.key)))}>
						<summary>Installed plugins ({plugins.length}) <span class="muted">• “Use” opens its pages, “Manage” its administrator pages</span></summary>
						<div class="plugin-grid">{#each plugins as g (g.name)}{@render permSet(g)}{/each}</div>
					</details>
				{/if}
			</Field>
			<div class="acts">
				<button class="btn">{editing ? 'Save changes' : 'Make this role'}</button>
				{#if editing}<a class="btn quiet" href="/admin/settings/roles">Cancel</a>{/if}
			</div>
		</form>
	{/key}
</Card>

<style>
	.roles { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-3); }
	.acts { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; margin-top: var(--space-2); }
	.remove { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
	.group { border: 0; padding: 0; margin: 0 0 var(--space-4); }
	.group legend { font-weight: var(--weight-semibold); margin-bottom: var(--space-2); }
	.plugins { margin: 0 0 var(--space-4); }
	.plugins > summary { cursor: pointer; font-weight: var(--weight-semibold); min-height: var(--control-h); display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
	.plugins > summary .muted { font-weight: var(--weight-regular); }
	.plugin-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr)); gap: 0 var(--space-6); margin-top: var(--space-3); }
	.later > summary { min-height: var(--control-h); display: flex; align-items: center; cursor: pointer; font-size: var(--text-sm); color: var(--muted); }
	.ready { align-items: flex-start; }
	.ready > input { width: 1.5rem; height: 1.5rem; flex: none; }
	.ready > span { display: grid; }
	.perm-hint { margin: 0 0 var(--space-2) var(--space-6); }
</style>
