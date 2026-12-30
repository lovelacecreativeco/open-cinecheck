<script lang="ts">
	import { enhance } from '$app/forms';
	import { busy } from '$lib/busy';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import SentEmails from '$lib/components/SentEmails.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { page } from '$app/state';
	import { actHere } from '$lib/more';
	let { data, form } = $props();
	const f = $derived(form as { which?: string; errors?: Record<string, string>; saved?: boolean; sent?: string; failed?: string } | null);
	const err = (k: string) => (f?.errors ?? {})[k];
	const c = $derived(data.config);
	/** How email goes out now, once one is chosen that works: what becomes of an email that comes back depends on it. */
	const way = $derived(data.ways.find((w) => w.value === c.via && w.value !== 'off' && !w.problem));
</script>

<svelte:head><title>Email • {data.program.name}</title></svelte:head>

<PageHeader title="Email" crumbs={[{ href: '/admin/settings', label: 'Settings' }]}>
	{#snippet sub()}How CineCheck sends email: your own SMTP server, or an email service through its plugin. Nothing is sent until you choose one.{/snippet}
</PageHeader>

{#if f?.saved}<Notice tone="ok" focus><p>Saved.</p></Notice>{/if}
{#if f?.which === 'save' && f.errors}<Notice tone="error" focus><p>Check the fields marked below.</p></Notice>{/if}

<form method="POST" action="?/save" use:enhance={busy} data-keep class="card" aria-labelledby="how-h">
	<h2 id="how-h">How email is sent</h2>
	<fieldset class="field">
		<legend>Send with</legend>
		{#each data.ways as w (w.value)}
			<label class="choice" for="via-{w.value}">
				<input type="radio" id="via-{w.value}" name="via" value={w.value} defaultChecked={c.via === w.value} aria-describedby={w.problem ? `via-${w.value}-p` : undefined} />
				{w.label}
			</label>
			{#if w.problem && w.value !== 'off'}<p class="hint way-hint" id="via-{w.value}-p">{w.value === 'smtp' ? 'Choose SMTP, then fill in its server below.' : w.problem.replace(/ under Settings → Plugins → [^.]*\./, '.')}{#if w.fix && w.value !== 'smtp'}{' '}<a href={w.fix}>Open its settings</a>{/if}</p>{/if}
		{/each}
		{#if err('via')}<p class="error-text">{err('via')}</p>{/if}
		{#if data.more.length}<p class="hint">{data.more.join(' and ')} {data.more.length === 1 ? 'is a plugin' : 'are plugins'}: install {data.more.length === 1 ? 'it' : 'one'} under <a href="/admin/settings/plugins#pg-Connections">Plugins</a> and give it your key, and it is listed here.</p>{/if}
	</fieldset>
	<Field id="from" label="From" hint="The address emails come from, like Media Center <gear@example.org>. It must be allowed by your server or service." error={err('from')}>
		{#snippet control(a)}<input name="from" type="text" {...a} defaultValue={c.from} readonly={c.fromEnv && !!c.from} autocomplete="off" />{/snippet}
	</Field>
	<Field id="reply_to" label="Replies go to" optional hint="Leave empty to have replies go to the From address." error={err('reply_to')}>
		{#snippet control(a)}<input name="reply_to" type="email" {...a} defaultValue={c.replyTo} autocomplete="off" />{/snippet}
	</Field>

	<!-- Shown only while SMTP is chosen: six boxes for a server nobody uses read as things to fill in. -->
	<div class="smtp-box">
	<h3>SMTP server</h3>
	{#if c.fromEnv}
		<Notice tone="info"><p>Set by the server’s environment (SMTP_HOST and the rest): {c.smtp.host}, port {c.smtp.port}{c.smtp.user ? `, as ${c.smtp.user}` : ''}{c.smtp.hasPass ? ', with a password' : ''}. Change it there and restart.</p></Notice>
	{:else}
		<div class="grid">
			<Field id="smtp_host" label="Server" hint="Like smtp.example.org." hintAfter error={err('smtp_host')}>
				{#snippet control(a)}<input name="smtp_host" type="text" {...a} defaultValue={c.smtp.host} autocomplete="off" spellcheck="false" />{/snippet}
			</Field>
			<Field id="smtp_port" label="Port" optional error={err('smtp_port')}>
				{#snippet control(a)}<input name="smtp_port" type="text" inputmode="numeric" {...a} defaultValue={String(c.smtp.port)} autocomplete="off" />{/snippet}
			</Field>
		</div>
		<Field id="smtp_security" label="Security">
			{#snippet control(a)}<select name="smtp_security" {...a}><option value="starttls" selected={c.smtp.security === 'starttls'}>STARTTLS (usually port 587)</option><option value="tls" selected={c.smtp.security === 'tls'}>TLS (usually port 465)</option><option value="none" selected={c.smtp.security === 'none'}>None (only on a private network)</option></select>{/snippet}
		</Field>
		<Field id="smtp_user" label="User name" optional>
			{#snippet control(a)}<input name="smtp_user" type="text" {...a} defaultValue={c.smtp.user} autocomplete="off" spellcheck="false" />{/snippet}
		</Field>
		<Field id="smtp_pass" label="Password" optional hint={data.secrets ?? (c.smtp.hasPass ? 'Set and stored encrypted. Leave empty to keep it.' : 'Stored encrypted; never shown again.')} error={err('smtp_pass')}>
			{#snippet control(a)}<input name="smtp_pass" type="password" {...a} autocomplete="new-password" disabled={!!data.secrets} />{/snippet}
		</Field>
		{#if c.smtp.hasPass}<div class="field"><label class="check" for="smtp_pass_clear"><input type="checkbox" id="smtp_pass_clear" name="smtp_pass_clear" value="yes" /> Remove the saved password</label></div>{/if}
	{/if}
	</div>
	<button class="btn">Save</button>
	{#if way}<p class="hint back-note">{#if way.cameBack}An email that comes back is marked in the list below and on the person’s page.{:else if way.cameBack === false}This page can’t tell yet when an email comes back. <a href={way.fix}>Connect that in the {way.label} settings</a>{:else}When an email can’t be delivered, the notice goes to your From address. This page can’t show it.{/if}</p>{/if}
</form>

<Card title="Automatic emails" headingId="auto-h">
	<p>{data.auto.on} of {data.auto.total} are on: reminders, confirmations and everything else the program sends by itself. Turn each on or off, and change what it says.</p>
	<p><a class="btn quiet" href="/admin/settings/email/automatic">Open automatic emails</a></p>
</Card>

<Card title="Send a test" headingId="test-h">
	{#if f?.sent}<Notice tone="ok" focus><p>Sent to {f.sent}. If it doesn’t arrive in a few minutes, check the spam folder and the From address.</p></Notice>{/if}
	{#if f?.failed}<Notice tone="error" focus><p>Not sent. {f.failed}</p></Notice>{/if}
	<form method="POST" action="?/test" use:enhance={busy}>
		<Field id="to" label="Send it to" error={err('to')}>
			{#snippet control(a)}<input name="to" type="email" {...a} defaultValue={data.me} autocomplete="email" />{/snippet}
		</Field>
		<button class="btn quiet">Send a test</button>
	</form>
	<p class="hint">Save first: the test uses the saved settings.</p>
</Card>

{#if f?.which === 'again'}<Notice tone={f.failed ? 'error' : 'ok'} focus><p>{f.failed ?? 'It goes out within a minute.'}</p></Notice>{/if}
{#if f?.which === 'stop'}<Notice tone={f.failed ? 'error' : 'ok'} focus><p>{f.failed ?? 'It won’t be sent.'}</p></Notice>{/if}
{#if data.recent.length}
	<Card title="Recent email" headingId="recent-h">
		<p class="hint">One that couldn’t be sent waits here and is tried again by itself, for up to three days.</p>
		<SentEmails emails={data.recent} more={data.moreRecent}>
			{#snippet after(e)}
				{#if e.status === 'waiting'}
					<form method="POST" action={actHere(page.url, {}, 'stop')} use:enhance={busy}><input type="hidden" name="id" value={e.id} /><button class="btn quiet small">Don’t send<span class="visually-hidden">: {e.subject}, to {e.to_email}</span></button></form>
				{:else if Number(e.again)}
					<form method="POST" action={actHere(page.url, {}, 'again')} use:enhance={busy}><input type="hidden" name="id" value={e.id} /><button class="btn quiet small">Send again<span class="visually-hidden">: {e.subject}, to {e.to_email}</span></button></form>
				{/if}
			{/snippet}
		</SentEmails>
		<ShowMore more={data.moreRecent} many="emails" />
	</Card>
{/if}

<style>
	/* Server and Port as one row of fixed widths. */
	.grid { display: grid; grid-template-columns: minmax(0, 26rem) 8rem; justify-content: start; gap: var(--space-3); align-items: start; }
	.way-hint { margin-top: 0; padding-left: var(--space-6); }
	form:has(input[name='via']:checked:not([value='smtp'])) .smtp-box { display: none; }
	@media (max-width: 30rem) { .grid { grid-template-columns: 1fr; } }
</style>
