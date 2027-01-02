<script lang="ts">
	import { enhance } from '$lib/enhance';
	import Icon, { ICONS, type IconName } from '$lib/components/Icon.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import AppOffer from '$lib/components/AppOffer.svelte';
	import BackupCodes from '$lib/components/BackupCodes.svelte';
	import PasskeyButton from '$lib/components/PasskeyButton.svelte';
	import ThemePicker from '$lib/components/ThemePicker.svelte';
	import { dayText, dayYearText, whenText } from '$lib/format';
	let { data, form } = $props();
	const said = $derived(form as { which: string; ok: boolean; message: string; errors?: Record<string, string>; codes?: string[] | null; offer?: Offer | null } | null);
	type Offer = { qr: { path: string; n: number }; key: string; held: string };
	const offer = $derived(said?.offer ?? data.offer);
	/** How many browsers stand open: this one, and the ones used last. */
	const FEW = 5;
	const err = (k: string) => said?.errors?.[k];
	// What plugins keep for each person (what to be told about, the phone app): their links in the menu's "Account".
	const more = $derived([...(data.bell ? [{ href: data.bell.href, label: data.bell.label, icon: 'bell' }] : []), ...data.menu.filter((l) => l.group === 'account' && l.href !== '/admin/me')]);
</script>

<svelte:head><title>Your account • {data.program.name}</title></svelte:head>

<PageHeader title="Your account" subtitle="{data.me.email} • {data.me.role} • here since {dayYearText(data.me.since)}">
	{#snippet actions()}<form method="POST" action="/admin/signin?/signout"><button class="btn quiet"><Icon name="signout" />Sign out</button></form>{/snippet}
</PageHeader>

{#if said}<Notice tone={said.ok ? 'ok' : 'error'} focus>{said.message}</Notice>{/if}

{#snippet browser(b: (typeof data.browsers)[number])}
	<li class="app">
		<span>{b.device} <span class="muted">• {b.here ? 'this one' : `last used ${whenText(b.seen_at)}`}{b.kiosk ? ' • locked as a counter screen' : ''}</span></span>
		{#if !b.here}<form method="POST" action="?/endBrowser" use:enhance><input type="hidden" name="ref" value={b.ref} /><button class="btn quiet small">Sign out{' '}<span class="visually-hidden">of {b.device}, last used {whenText(b.seen_at)}</span></button></form>{/if}
	</li>
{/snippet}

{#snippet pw(id: string)}
	{#if !data.just}<div class="field"><label for={id}>Your password</label><input {id} name="current_password" type="password" required autocomplete="current-password" aria-describedby="{id}-h" /><p class="hint" id="{id}-h">You signed in a while ago, so we ask once more.</p></div>{/if}
{/snippet}

<div class="settings-page">
	{#if more.length}
		<div class="more"><Card title="Yours" headingId="more-h"><ul class="rows">{#each more as l (l.href)}<li><a href={l.href}><Icon name={(l.icon in ICONS ? l.icon : 'plug') as IconName} />{l.label}</a></li>{/each}</ul></Card></div>
	{/if}
	<Card title="Your name" headingId="name-h">
		<form method="POST" action="?/name" use:enhance>
			<div class="field"><label for="acc-name">Name</label><input id="acc-name" name="name" value={data.me.name} maxlength="80" required autocomplete="name" aria-describedby="acc-name-h" /><p class="hint" id="acc-name-h">Shown beside what you do: who handed gear out, who wrote a note.</p></div>
			<button class="btn quiet">Save name</button>
		</form>
	</Card>
	<Card title="Light or dark" headingId="theme-h">
		<ThemePicker scheme={data.scheme} next="/admin/me" />
		<p class="hint">For this device only.</p>
	</Card>
	<Card title="Password" headingId="pw-h">
		<form method="POST" action="?/password" use:enhance>
			<input class="sr-only" name="username" autocomplete="username" value={data.me.email} tabindex="-1" aria-hidden="true" readonly />
			<div class="field"><label for="acc-now">Current password</label><input id="acc-now" name="current_password" type="password" required autocomplete="current-password" aria-invalid={err('current_password') ? 'true' : undefined} aria-describedby={err('current_password') ? 'acc-now-e' : undefined} />{#if err('current_password')}<p class="field-error" id="acc-now-e">{err('current_password')}</p>{/if}</div>
			<div class="field"><label for="acc-new">New password</label><input id="acc-new" name="new_password" type="password" required minlength="10" autocomplete="new-password" aria-invalid={err('new_password') ? 'true' : undefined} aria-describedby="acc-new-h{err('new_password') ? ' acc-new-e' : ''}" /><p class="hint" id="acc-new-h">At least 10 characters. Your other devices are signed out.</p>{#if err('new_password')}<p class="field-error" id="acc-new-e">{err('new_password')}</p>{/if}</div>
			<button class="btn quiet">Change password</button>
		</form>
	</Card>
	<Card title="Second step at sign-in" headingId="second-h">
		{#if said?.codes}<BackupCodes codes={said.codes} />{/if}
		<p>{data.has ? 'You use one of these after your password. A passkey alone is enough.' : 'Off. With one, somebody who learns your password still can’t get in.'}{data.needs ? ' Your role needs one.' : ''}</p>
		{#if data.has}
			<ul class="rows">
				{#if data.second.app}{@const a = data.second.app}<li class="step"><div><strong>Authenticator app</strong> <span class="muted">• {a.lost ? 'stopped working: this server has a new key. Set it up again below' : `since ${dayText(a.since)}`}</span></div>
					<Fold level={3} title="Remove the app"><form method="POST" action="?/dropStep" use:enhance><input type="hidden" name="which" value="app" />{@render pw('pw-app')}<button class="btn quiet danger">Remove the app</button></form></Fold></li>{/if}
				{#each data.second.passkeys as p (p.id)}<li class="step"><div><strong>{p.name}</strong> <span class="muted">• passkey since {dayText(p.since)}{p.used ? `, last used ${dayText(p.used)}` : ''}</span></div>
					<Fold level={3} title="Remove {p.name}"><form method="POST" action="?/dropStep" use:enhance><input type="hidden" name="which" value={p.id} />{@render pw(`pw-${p.id}`)}<button class="btn quiet danger">Remove this passkey</button></form></Fold></li>{/each}
				<li class="step"><div><strong>Backup codes</strong> <span class="muted">• {data.second.backups} left</span></div>
					<Fold level={3} title="Make new backup codes"><form method="POST" action="?/backups" use:enhance>{@render pw('pw-codes')}<button class="btn quiet">Make 10 new codes</button><p class="hint">The old ones stop working.</p></form></Fold></li>
			</ul>
		{/if}
		{#if data.passkeys}
			<Fold level={3} title="Add a passkey"><p>Your fingerprint, your face or this device’s PIN.</p><form method="POST" action="?/addPasskey" use:enhance>{@render pw('pw-key')}
				<div class="field"><label for="key-name">What to call it</label><input id="key-name" name="name" maxlength="60" autocomplete="off" aria-describedby="key-name-h" /><p class="hint" id="key-name-h">Like “My phone”. Empty: the name of this device.</p></div>
				<PasskeyButton what="add" label="Make a passkey" without="This browser can’t make one here." /></form></Fold>
		{:else}<p class="hint">Passkeys need this program to have a proper address that starts with https. An authenticator app works everywhere.</p>{/if}
		{#if offer}
			<Fold level={3} title={data.second.app ? 'Move the app to a new phone' : 'Add an authenticator app'} open={!!said?.offer || !!data.second.app?.lost}>
				{#if data.second.app && 'qr' in offer}<p>Do this with the new phone. The app on the old one stops working here; your backup codes stay.</p>{/if}
				{#if 'qr' in offer}<form method="POST" action="?/addApp" use:enhance><AppOffer {offer} error={said?.offer ? ' ' : null} />{@render pw('pw-offer')}<button class="btn quiet">{data.second.app ? 'Move it here' : 'Add the app'}</button></form>
				{:else}<p>{offer.problem}</p>{/if}
			</Fold>
		{/if}
	</Card>
	<Card title="Where you are signed in" headingId="dev-h">
		<ul class="rows">
			{#each data.browsers.slice(0, FEW) as b (b.ref)}
				{@render browser(b)}
			{/each}
		</ul>
		{#if data.browsers.length > FEW}
			<Fold level={3} title="{data.browsers.length - FEW} older {data.browsers.length - FEW === 1 ? 'one' : 'ones'}"><ul class="rows">{#each data.browsers.slice(FEW) as b (b.ref)}{@render browser(b)}{/each}</ul></Fold>
		{/if}
		{#if data.apps.length}
			<h3>Apps</h3>
			<ul class="rows">{#each data.apps as a (a.ref)}<li><form method="POST" action="?/endApp" use:enhance class="app"><input type="hidden" name="ref" value={a.ref} /><span>{a.device} <span class="muted">• last used {whenText(a.seen_at)}</span></span><button class="btn quiet small" aria-label="Sign out {a.device}">Sign out</button></form></li>{/each}</ul>
		{/if}
		<p>Not sure one of these is you? Sign it out, and change your password above. The button below signs out all but this one.</p>
		<form method="POST" action="?/signOutOthers" use:enhance><button class="btn quiet">Sign out my other devices</button></form>
	</Card>
	<Card title="On a phone’s home screen" headingId="phone-h">
		<p>Open this program in the phone’s browser. iPhone: Share, then <strong>Add to Home Screen</strong>. Android: the menu, then <strong>Add to Home screen</strong> or <strong>Install</strong>. It opens on Home, and needs a connection as before.</p>
	</Card>
</div>

<style>
	/* Beside the page the menu has the same pages. */
	@media (min-width: 64rem) { .more { display: none; } }
	.rows { list-style: none; margin: 0 0 var(--space-3); padding: 0; }
	.rows li { border-bottom: 1px solid var(--line); }
	.rows li:last-child { border-bottom: 0; }
	.rows a { display: flex; align-items: center; gap: var(--space-2); min-height: var(--target); color: var(--text); text-decoration: none; }
	.rows a:hover { text-decoration: underline; }
	.step { padding: var(--space-2) 0; }
	.app { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-3); padding: var(--space-2) 0; }
	.app > span { flex: 1 1 14rem; min-width: 0; }
	.app button { white-space: nowrap; }
</style>
