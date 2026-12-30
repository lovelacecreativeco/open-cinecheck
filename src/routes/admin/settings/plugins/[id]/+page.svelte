<script lang="ts">
	import { lowerLabel } from '$lib/terms';
	import { enhance } from '$app/forms';
	import { busy } from '$lib/busy';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	import PluginSettingsForm from '$lib/components/PluginSettingsForm.svelte';
	import { PLUGIN_AUDIENCES } from '$lib/plugin-api';
	let { data, form } = $props();
	const p = $derived(data.plugin);
	const f = $derived(form as { which?: string; of?: string; saved?: boolean; message?: string; field?: string } | null);
	/** "Secret key" → "secret key", "API key" stays: only an ordinary first word is lowered. */
	const list = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);
	const stop = (t: string) => (/[.!?]$/.test(t.trim()) ? t : `${t.trim()}.`);
</script>

<svelte:head><title>{p.name} • Settings • {data.program.name}</title></svelte:head>

<PageHeader title={p.name} crumbs={[{ href: '/admin/settings', label: 'Settings' }, { href: '/admin/settings/plugins', label: 'Plugins' }]} subtitle={p.description}>
	{#snippet status()}
		{#if p.enabled && p.needs.length}<StatusBadge tone="warn">Needs its {lowerLabel(p.needs[0])}</StatusBadge>{:else if p.enabled}<StatusBadge tone="ok">Installed</StatusBadge>{:else if p.installedBefore}<StatusBadge>Uninstalled, records kept</StatusBadge>{:else}<StatusBadge>Not installed</StatusBadge>{/if}
		{#if p.uploaded}<StatusBadge tone="warn">Uploaded</StatusBadge>{/if}
	{/snippet}
	{#snippet actions()}
		{#if p.enabled && p.page}<a class="btn" href={p.page}>Open {p.name}</a>{/if}
		{#if data.isAdmin}
			<form method="POST" action={p.enabled ? '?/uninstall' : '?/install'} use:enhance={busy}>
				<input type="hidden" name="id" value={p.id} />
				<button class="btn {p.enabled ? 'quiet' : ''}" aria-label="{p.enabled ? 'Uninstall' : 'Install'} {p.name}">{p.enabled ? 'Uninstall' : 'Install'}</button>
			</form>
		{/if}
	{/snippet}
</PageHeader>

<p class="bestfor">Best for: {#each p.bestFor as t, i (t)}{i ? ', ' : ''}<a href="/admin/settings/plugins?for={t}">{PLUGIN_AUDIENCES[t]}</a>{/each}</p>

<div id="plugin-{p.id}">
{#if data.justInstalled && p.needs.length && !f}
	<Notice tone="warn" focus>{p.name} is installed. Add its {list(p.needs.map(lowerLabel))} below to switch it on.</Notice>
{/if}
{#if p.problem && !p.enabled}<Notice tone="error" title="Switched off by itself">{stop(p.problem)} Press Install to try again.</Notice>{/if}
{#if f?.which === 'uninstall' && f.message}
	<Notice tone="warn" title="Uninstall {p.name}?" focus>
		<p>{f.message} Its records are kept, and installing it again brings everything back.</p>
		<form method="POST" action="?/uninstall" use:enhance={busy} class="sure">
			<input type="hidden" name="id" value={p.id} /><input type="hidden" name="sure" value="yes" />
			<button class="btn danger">Uninstall anyway</button>
			<a class="btn quiet" href="/admin/settings/plugins/{p.id}">Keep it</a>
		</form>
	</Notice>
{:else if f?.message}<Notice tone={f.saved ? 'ok' : 'error'} focus>{f.message}</Notice>{/if}

{#if p.fields.length}
	<Card title="Settings" headingId="psettings-h">
		{#if !data.isAdmin}
			<p class="muted">Only an administrator can see and change {p.name}’s settings.</p>
		{:else}
			{#if !p.enabled}<p class="hint">You can fill these in now; they are used once {p.name} is installed.</p>{/if}
			<PluginSettingsForm id={p.id} name={p.name} fields={p.fields} values={p.values as Record<string, unknown>} error={f} />
		{/if}
	</Card>
{:else if p.enabled}
	<p class="muted no-settings">{p.name} has no settings of its own.{#if p.page}{' '}Everything it does is on <a href={p.page}>its page</a>.{/if}</p>
{/if}

{#if p.worksWith.length}
	<Card title="Works with" headingId="works-h">
		<ul class="works">
			{#each p.worksWith as w (w.id)}
				<li>
					<span><a href="/admin/settings/plugins/{w.id}">{w.name}</a>{#if w.on}<span class="muted">{' (installed)'}</span>{/if}: {stop(w.line)}</span>
					{#if !w.on && data.isAdmin}
						<form method="POST" action="?/install" use:enhance={busy}>
							<input type="hidden" name="id" value={w.id} />
							<button class="btn quiet small">Install it too{' '}<span class="visually-hidden">({w.name}, to use with {p.name})</span></button>
						</form>
					{/if}
				</li>
			{/each}
		</ul>
	</Card>
{/if}
{#if p.adds.length}
	<Card title="What it adds" headingId="adds-h">
		<ul class="adds">{#each p.adds as a (a)}<li>{a}</li>{/each}</ul>
	</Card>
{/if}

{#if data.isAdmin && p.uploaded}
	<Card title="Its file" headingId="file-h">
		<p>{p.name} was uploaded to this server rather than built in.</p>
		<ConfirmDialog action="?/removeFile" title="Delete {p.name}’s file?" trigger="Delete the uploaded file" confirm="Delete the file">
			<p>The plugin is uninstalled and its file deleted from the server. Its tables and records are kept.</p>
			{#snippet fields()}<input type="hidden" name="id" value={p.id} />{/snippet}
		</ConfirmDialog>
	</Card>
{/if}

</div>

<p class="back"><a href="/admin/settings/plugins">All plugins, installed or not</a></p>

<style>
	.bestfor { margin: calc(-1 * var(--space-2)) 0 var(--space-4); color: var(--muted); font-size: var(--text-sm); }
	.sure { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }
	.adds { margin: 0; padding-left: var(--space-5); }
	.works { list-style: none; margin: 0; padding: 0; }
	.works li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-1) var(--space-3); min-height: var(--target); }
	.works li + li { border-top: 1px solid var(--line); }
	.works form { margin: 0; }
	.adds li + li { margin-top: var(--space-1); }
	.no-settings { margin: 0 0 var(--space-5); }
	.back { margin-top: var(--space-6); }
</style>
