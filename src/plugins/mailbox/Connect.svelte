<!-- @component
Connecting a mailbox: with a sign-in where the program has one set up, else with an address and a password.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `ways` | `Array<{ id: string; label: string; problem: string \| null }>` | none | The sign-ins there are. |
| `first` | `boolean` | `false` | Nothing is connected yet: it stands open. |
| `form` | `Record<string, unknown> \| null` | `null` | What the last press answered. |

```svelte
<Connect ways={[{ id: 'google', label: 'Gmail', problem: null }]} first />
```
-->
<script lang="ts">
	import { at } from '$lib/addresses';
	import { enhance } from '$app/forms';
	import Field from '$lib/components/ui/Field.svelte';
	let { ways, first = false, form = null }: { ways: Array<{ id: string; label: string; problem: string | null }>; first?: boolean; form?: Record<string, unknown> | null } = $props();
	const v = $derived((form?.values ?? {}) as Record<string, string>), e = $derived((form?.errors ?? {}) as Record<string, string>);
	const ready = $derived(ways.filter((w) => !w.problem));
	const APPS: Array<[RegExp, string, string]> = [
		[/@(icloud|me|mac)\.com$/i, 'iCloud wants an app password, not the one you sign in with.', 'https://account.apple.com/account/manage'],
		[/@(gmail|googlemail)\.com$/i, 'Gmail wants an app password, which needs two-step verification on your account.', 'https://myaccount.google.com/apppasswords'],
		[/@(yahoo\.[a-z.]+|ymail\.com|aol\.com)$/i, 'Yahoo wants an app password, not the one you sign in with.', 'https://login.yahoo.com/account/security'],
		[/@fastmail\./i, 'Fastmail wants an app password with mail access.', 'https://app.fastmail.com/settings/security/apps'],
		[/@(outlook|hotmail|live|msn)\./i, 'Microsoft no longer takes a password here. Use the Outlook button, or ask an administrator to set it up.', '']
	];
	let address = $state(''), busy = $state(false);
	const app = $derived(APPS.find(([re]) => re.test((address || v.address || '').trim())));
</script>

<section class="connect" aria-labelledby="connect"><h2 id="connect">{first ? 'Connect your email' : 'Connect another mailbox'}</h2>
	{#if ready.length}<div class="ways">{#each ready as w (w.id)}<a class="btn" data-sveltekit-reload href="/signin/with/{w.id}?purpose=own-mail&next={encodeURIComponent(at('/p/mailbox') ?? '')}">Connect {w.label}</a>{/each}</div><p class="muted">You sign in there and say yes; no password comes here.</p>{/if}
	<details open={first ? !ready.length || !!form?.errors : !!form?.errors}><summary>With an address and a password</summary>
		<form method="POST" action="?/connect" use:enhance={() => { busy = true; return async ({ update }) => { await update({ reset: false }); busy = false; }; }}>
			<Field id="address" label="Your email address" error={e.address}>{#snippet control(a)}<input {...a} type="email" name="address" autocomplete="email" required value={v.address ?? ''} oninput={(x) => (address = x.currentTarget.value)} />{/snippet}</Field>
			<Field id="password" label="Password" hint={app ? app[1] : 'Many mail services want an app password: one you make in your account there, only for this.'} error={e.password}>{#snippet control(a)}<input {...a} type="password" name="password" autocomplete="off" required />{/snippet}</Field>
			{#if app?.[2]}<p class="small"><a href={app[2]} target="_blank" rel="noreferrer">Make an app password there</a></p>{/if}
			<Field id="name" label="Your name on what you send" optional hint="Yours, as the staff list has it, when you leave it empty.">{#snippet control(a)}<input {...a} type="text" name="name" maxlength="120" value={v.name ?? ''} />{/snippet}</Field>
			<details open={!!(e.imap || e.smtp || v.imap || v.smtp || v.login)}><summary>Mail servers and user name</summary>
				<p class="muted small">Leave these empty: they are worked out from the address. Fill them in when that doesn’t work.</p>
				<Field id="imap" label="Incoming mail (IMAP)" optional hint="Like imap.example.org, with :993 or another port after it." error={e.imap}>{#snippet control(a)}<input {...a} type="text" name="imap" value={v.imap ?? ''} />{/snippet}</Field>
				<Field id="smtp" label="Outgoing mail (SMTP)" optional hint="Like smtp.example.org:465 or :587." error={e.smtp}>{#snippet control(a)}<input {...a} type="text" name="smtp" value={v.smtp ?? ''} />{/snippet}</Field>
				<Field id="login" label="User name" optional hint="Only when it isn’t your email address.">{#snippet control(a)}<input {...a} type="text" name="login" autocomplete="off" value={v.login ?? ''} />{/snippet}</Field>
			</details>
			<button class="btn" class:quiet={ready.length > 0} disabled={busy}>{busy ? 'Trying it…' : 'Connect'}</button>
			<p class="muted small">It is tried first, reading and sending, and kept only when both work.</p>
		</form></details>
	{#each ways.filter((w) => w.problem) as w (w.id)}<p class="muted small">{w.label} can be connected with a sign-in once an administrator sets it up: {w.problem}</p>{/each}
	<h3>What happens with your email</h3>
	<ul><li>Only you see it. An administrator can’t open it, and the activity record says only that a mailbox was connected or an email was sent.</li><li>Here is kept who wrote, the subject, the date and the first words, for the list. The emails themselves stay at your mail service and are fetched when you open one.</li><li>What you share with the team, one conversation at a time, is copied for them. Nothing else ever is.</li><li>The password is kept encrypted. Disconnecting takes it and the list away at once.</li></ul>
</section>

<style>
	.connect { max-width: 44rem; }
	.connect h2 { font-size: var(--text-lg); }
	.ways { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-bottom: var(--space-2); }
	form { display: grid; gap: var(--space-4); justify-items: start; padding: var(--space-3) 0; }
	form > :global(*) { width: 100%; }
	form > button { width: auto; }
	details details { padding: var(--space-2) 0; }
	h3 { margin-top: var(--space-5); font-size: var(--text-page); }
	.small { font-size: var(--text-sm); margin: 0; }
</style>
