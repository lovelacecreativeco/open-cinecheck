<script lang="ts">
	import { fileSize as size } from '$lib/text';
	import { lower } from '$lib/terms';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import { whenText } from '$lib/format';
	let { data, form } = $props();
	const hourName = (h: number) => (h === 0 ? 'midnight' : h === 12 ? 'noon' : `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`);
</script>

<svelte:head><title>Backup • Settings • {data.program.name}</title></svelte:head>

<PageHeader title="Backup" crumbs={[{ href: '/admin/settings', label: 'Settings' }]}>{#snippet sub()}<span id="backup-sub">Keep a copy of everything somewhere other than this server.</span>{/snippet}</PageHeader>

{#if form?.night}<Notice tone={form.night.ok ? 'ok' : 'error'} focus>{form.night.message}</Notice>{/if}
{#if form?.started}
	<Notice tone="ok" focus title="This server has a new key.">
		<p>Type the passwords and keys in Settings again (email, payments, connections).{#if form.cleared}{' '}{form.cleared.toLocaleString('en-US')} student {form.cleared === 1 ? 'ID was' : 'IDs were'} cleared: import the class rosters again and each person gets theirs back. Anyone the roster can’t place for certain is listed there, never guessed.{/if}</p>
	</Notice>
{:else if data.keyLost}
	<Card headingId="key-h">
		<h2 id="key-h">This server’s key is missing</h2>
		<p>Everything is here except what the key opened: passwords saved in Settings, and student IDs. That is normal on a copy brought back from a backup.</p>
		<p>If whoever runs the server still has the old <code>secret.key</code>, they can put it back beside the database and restart, and nothing is lost. If not, start with a new key.</p>
		{#if data.isAdmin}
			<form method="POST" action="?/newkey" use:enhance={busy} class="new-key">
				<label class="choice" for="sure-key"><input type="checkbox" id="sure-key" name="sure" value="yes" required /> Yes, start with a new key. Saved passwords are typed again, and student IDs come back with the next roster.</label>
				<button class="btn">Start with a new key</button>
				{#if form?.message}<p class="error-text" role="alert">{form.message}</p>{/if}
			</form>
		{:else}<p class="muted">Only an administrator can do that.</p>{/if}
	</Card>
{/if}

<Card headingId="backup-h" labelledby="backup-sub">
	{#if data.backup.kind === 'download'}
		<p>Everything ({lower(data.terms.gear)}, people, every {lower(data.terms.booking)} and its history) is one file. Download it to keep a copy somewhere safe; copying the data folder while the app runs can miss the latest changes.</p>
		{#if data.isAdmin}<p><a class="btn" href="/admin/settings/backup" download>Download a backup</a></p>
		<p><b>To bring one back:</b> whoever runs the server stops the app, puts the file where the database was and starts it again. <a href="https://opencinecheck.com/docs/hosting/backups#put-one-back">The steps, one by one</a></p>{:else}<p class="muted">Only an administrator can download a backup.</p>{/if}
		{#if data.ownKey}<p><b>Keep one more file, once:</b> {#if data.keyPath}<code class="path">{data.keyPath}</code>{:else}<code>secret.key</code>, beside the database{/if} on the server. Whoever runs the server copies it from there. It opens the passwords saved in Settings and matches student IDs, and it isn’t in the backup, so a lost backup gives neither away. Without it a copy you bring back has everything else, and this page lets you start with a new key.</p>{/if}
	{:else}
		<!-- Postgres: there is no one file to hand over here, so this says how the server's administrator backs it up. -->
		<p>Everything ({lower(data.terms.gear)}, people, every {lower(data.terms.booking)} and its history) is in a Postgres database, so this page can't hand you a file. Whoever runs the server backs it up there with <code>pg_dump</code>, for example every night, and keeps the copies somewhere other than the server:</p>
		<p class="backup-cmd"><code>{data.backup.backup}</code></p>
		<p>To bring a copy back: <code>{data.backup.restore}</code></p>
		<p><a href={data.backup.docs}>How to back up and restore Postgres</a></p>
	{/if}
</Card>

{#if data.nightly}
	{@const n = data.nightly}
	<Card title="A copy every night" headingId="nightly-h">
		<p>The program copies everything by itself, opens each copy to see that it works, and removes the oldest. If the server is off at that hour, it is made when it is back.</p>
		{#if data.isAdmin}
			<form method="POST" action="?/nightly" use:enhance={busy} data-keep class="nightly">
				<label class="check" for="night-on"><input type="checkbox" id="night-on" name="on" value="yes" checked={n.on} /> Make a copy every night</label>
				<div class="field"><label for="night-hour">At</label><select id="night-hour" name="hour" value={String(n.hour)}>{#each { length: 24 } as _, h (h)}<option value={String(h)} selected={h === n.hour}>{hourName(h)}</option>{/each}</select></div>
				<div class="field"><label for="night-keep">Copies to keep</label><input type="number" id="night-keep" name="keep" min={n.limits.min} max={n.limits.max} value={n.keep} required /></div>
				<button class="btn">Save</button>
			</form>
			<p class="hint">They go to <code class="path">{n.dir}</code> on the server.{#if !n.apart}{' '}That looks like the same disk as the database, so a broken disk takes both. Whoever runs the server can name a folder on another one with <code>BACKUP_DIR</code>. Until then, download one now and then too.{/if}</p>
		{:else}<p class="muted">{n.on ? `On, at ${hourName(n.hour)}.` : 'Off.'} Only an administrator can change it.</p>{/if}
		{#if n.copies.length}
			<ul class="copies">
				{#each n.copies as c (c.name)}
					<li><span>{whenText(c.at)}</span><span class="muted">{size(c.bytes)}</span>{#if data.isAdmin}<a href="/admin/settings/backup?copy={c.name}" download>Download{' '}<span class="visually-hidden">the copy of {whenText(c.at)}</span></a>{/if}</li>
				{/each}
			</ul>
			{#if n.total > n.copies.length}<p><a href="?copies=all#nightly-h">Show all {n.total}</a></p>{/if}
		{:else}<p class="muted">No copies yet.</p>{/if}
		{#if data.isAdmin}<form method="POST" action="?/copy" use:enhance={busy}><button class="btn quiet" data-busy="Making it…">Make a copy now</button></form>{/if}
	</Card>
{/if}

<style>
	.nightly { margin-block-end: var(--space-4); }
	.nightly input[type='number'] { inline-size: 6rem; }
	.copies { list-style: none; padding: 0; margin: 0; }
	.copies li { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); padding-block: var(--space-2); border-block-end: 1px solid var(--line); }
	.copies li span:first-child { flex: 1 1 12rem; }
	.path { overflow-wrap: anywhere; }
	.new-key { display: grid; gap: var(--space-3); justify-items: start; }
	.backup-cmd { padding: var(--space-2) var(--space-3); background: var(--ink-2); border-radius: var(--radius-sm); overflow-wrap: anywhere; }
</style>
