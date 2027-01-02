<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Field from '$lib/components/ui/Field.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import CopyLine from '$lib/components/CopyLine.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId } from '$lib/more';
	import { dayText, whenText } from '$lib/format';
	let { data, form } = $props();
	const e = $derived((form?.errors ?? {}) as Record<string, string>);
	const given = $derived(form?.given ?? null);
</script>

<svelte:head><title>People • Settings • {data.program.name}</title></svelte:head>

<PageHeader title="People" crumbs={[{ href: '/admin/settings', label: 'Settings' }]} subtitle="Who signs in to run the counter, and what each may do.{data.canStaff ? '' : ' Only an administrator can add or remove people.'}" />

<Card title="People who run the counter" headingId="staff-h">
	{#if given}
		<Notice tone="ok" focus title={form?.which === 'staff' ? `${given.name} is added.` : `A link for ${given.name}`}>
			<p>{given.did === 'queued' ? `We emailed ${given.email} a link to choose a password. You can also give it to them yourself:` : `Give ${given.name} this link to choose a password:`}</p>
			<CopyLine id="given-link" label="The link" value={given.link} hint="Shown only now. It works once, until {whenText(given.until)}." />
		</Notice>
	{/if}
	{#if form?.which === 'link' && !form.saved}<Notice tone="error" focus>{form.message}</Notice>{/if}
	{#if form?.which === 'remove'}<Notice tone={form.saved ? 'ok' : 'error'} focus>{form.message}</Notice>{/if}
	{#if form?.which === 'password' && form.saved}<Notice tone="ok" focus>Password changed. Any other place they were signed in is signed out.</Notice>{/if}
	<ul class="plain staff-list">
		{#each data.staffList as p (p.id)}
			{@const mine = p.id === data.meId}
			{@const pwErr = form?.which === 'password' && form.who === p.id ? ((form.errors ?? {}) as Record<string, string>) : {}}
			<li>
				{p.name} <span class="muted">• {p.email} • {p.role === 'admin' ? 'Administrator' : p.role_name ?? data.staffWord}{mine ? ' • you' : ''}{p.second ? ' • second step on' : ''}{p.linkUntil ? ` • link to choose a password, until ${whenText(p.linkUntil)}` : ''}</span>
				{#if form?.which === 'devices' && form.who === p.id}<Notice tone={form.saved ? 'ok' : 'error'} focus>{form.message}</Notice>{/if}
				{#if form?.which === 'step' && form.who === p.id}<Notice tone={form.saved ? 'ok' : 'error'} focus>{form.message}</Notice>{/if}
				{#if form?.which === 'role' && form.who === p.id}<Notice tone={form.saved ? 'ok' : 'error'} focus>{form.message}</Notice>{/if}
				{#if mine || p.manage}
					<details open={(Object.keys(pwErr).length > 0) || undefined}>
						<summary>{mine ? 'Your password and devices' : `Change ${p.name}’s password, role or devices, or remove them`}</summary>
						{#if p.manage && !mine}
							<form method="POST" action="?/passwordLink" use:enhance={busy} class="remove link">
								<input type="hidden" name="who" value={p.id} />
								<button class="btn quiet">{data.emailsLinks ? `Email ${p.name} a link to choose a password` : `Make a link for ${p.name} to choose a password`}</button>
								<span class="hint">Best for someone who forgot theirs. You never see the password. The old one works until they choose.</span>
							</form>
						{/if}
						<form method="POST" action="?/password" use:enhance={busy}>
							<input type="hidden" name="who" value={p.id} />
							<div class="row">
								{#if mine}
									<Field id="cur-{p.id}" label="Current password" error={pwErr.current_password}>{#snippet control(a)}<input type="password" name="current_password" {...a} autocomplete="current-password" />{/snippet}</Field>
								{/if}
								<Field id="new-{p.id}" label="New password" hint="At least 10 characters." error={pwErr.new_password}>{#snippet control(a)}<input type="password" name="new_password" {...a} autocomplete="new-password" />{/snippet}</Field>
							</div>
							<button class="btn quiet">Change password</button>
						</form>
						<form method="POST" action="?/signOutOthers" use:enhance={busy} class="remove">
							<input type="hidden" name="who" value={p.id} />
							<button class="btn quiet">{mine ? 'Sign out my other devices' : `Sign ${p.name} out everywhere`}</button>
							<span class="hint">For a lost phone or a computer left open. {mine ? 'You stay signed in here.' : 'Their password stays the same.'} A kiosk screen locked under {mine ? 'your' : 'their'} name goes back to the sign-in.</span>
						</form>
						{#if p.manage && !mine && p.second}
							<form method="POST" action="?/resetStep" use:enhance={busy} class="remove">
								<input type="hidden" name="who" value={p.id} />
								<label class="choice" for="step-{p.id}"><input type="checkbox" id="step-{p.id}" name="sure" value="yes" required /> Yes, take it away</label>
								<button class="btn quiet danger">Take away {p.name}’s second step</button>
								<span class="hint">For a lost phone. Make sure it is really {p.name} who asks: until they set up a new one, the password alone lets somebody in.</span>
							</form>
						{/if}
						{#if p.manage && !mine}
							<form method="POST" action="?/role" use:enhance={busy} class="role-form">
								<input type="hidden" name="who" value={p.id} />
								<Field id="role-{p.id}" label="Role" hint="What they may do. Administrator holds everything.">
									{#snippet control(a)}<select name="role" {...a}>
										{#if data.grantable.includes('admin')}<option value="admin" selected={p.role === 'admin'}>Administrator</option>{/if}
										{#if data.grantable.includes('staff')}<option value="staff" selected={p.role === 'staff' && !p.role_id}>{data.staffWord}</option>{/if}
										{#each data.roles.filter((r) => data.grantable.includes(`r${r.id}`)) as r (r.id)}<option value="r{r.id}" selected={p.role_id === r.id}>{r.name}</option>{/each}
									</select>{/snippet}
								</Field>
								<button class="btn quiet">Change role</button>
							</form>
						{/if}
						{#if p.manage}
							<!-- Its own page: what they still hold comes first, and who gets it. -->
							<div class="remove">
								<a class="btn quiet danger" href="/admin/settings/people/{p.id}/remove">Remove {mine ? 'me' : p.name}</a>
								<span class="hint">First it shows what {mine ? 'you still hold' : 'they still hold'}, so you can give it to somebody else.</span>
							</div>
						{/if}
					</details>
				{/if}
			</li>
		{/each}
	</ul>
	{#if data.canStaff}
		<p><a href="/admin/settings/roles">Roles and what each may do</a></p>
		{#if form?.which === 'staff' && form.saved && !given}<Notice tone="ok" focus>Added. Give them their password in person.</Notice>{/if}
		<details open={(form?.which === 'staff' && !form.saved) || undefined}>
			<summary>Add someone</summary>
			<form method="POST" action="?/staff" use:enhance={busy}>
				<div class="row">
					<Field id="sname" label="Name" error={form?.which === 'staff' ? e.sname : null}>{#snippet control(a)}<input type="text" name="sname" maxlength="80" {...a} autocomplete="off" />{/snippet}</Field>
					<Field id="semail" label="Email" error={form?.which === 'staff' ? e.semail : null}>{#snippet control(a)}<input type="email" name="semail" maxlength="120" {...a} autocomplete="off" />{/snippet}</Field>
				</div>
				<div class="row">
					<Field id="spassword" label="Password" optional hint="Leave it empty and {data.emailsLinks ? 'we email them' : 'you get'} a link to choose their own. Or type one, at least 10 characters." error={form?.which === 'staff' ? e.spassword : null}>{#snippet control(a)}<input type="password" name="spassword" {...a} autocomplete="new-password" />{/snippet}</Field>
					<Field id="srole" label="Role" error={form?.which === 'staff' ? e.srole : null}>
						{#snippet control(a)}<select name="srole" {...a}>{#if data.grantable.includes('staff')}<option value="staff">{data.staffWord}</option>{/if}{#if data.grantable.includes('admin')}<option value="admin">Administrator</option>{/if}{#each data.roles.filter((r) => data.grantable.includes(`r${r.id}`)) as r (r.id)}<option value="r{r.id}">{r.name}</option>{/each}</select>{/snippet}
					</Field>
				</div>
				<button class="btn quiet">Add</button>
			</form>
		</details>
	{/if}
	{#if data.left.length}
		<details open={data.leftMore.asked || undefined}>
			<summary>People who left ({data.leftMore.total})</summary>
			<p class="hint">Open one to see what is still in their name, and give it to somebody.</p>
			<ul class="plain">{#each data.left as p, i (p.id)}<li id={moreId(i, data.leftMore)}><a href="/admin/settings/people/{p.id}/remove">{p.name}</a> <span class="muted">• {dayText(p.removed_at)}</span></li>{/each}</ul>
			<ShowMore more={data.leftMore} many="people who left" />
		</details>
	{/if}
</Card>

<style>
	.staff-list li { padding: var(--space-2) 0; }
	.staff-list details { margin-top: var(--space-2); }
	.role-form { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: end; margin-top: var(--space-3); }
	.role-form :global(.field) { margin-bottom: 0; }
	.remove { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; margin-top: var(--space-3); }
</style>
