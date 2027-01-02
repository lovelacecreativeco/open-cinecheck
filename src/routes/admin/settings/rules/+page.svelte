<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import LongMenu from '$lib/components/LongMenu.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import { groupLabel, siteWords } from '$lib/terms';
	import { whenText } from '$lib/format';
	import { moreId } from '$lib/more';
	let { data, form } = $props();
	type F = {
		which?: string; rule?: string; ask?: Record<string, string>; action?: string; field?: string; ok?: boolean; message?: string;
		id?: number; name?: string; for?: string; group?: number
	} | null;
	const f = $derived(form as F);
	const gl = $derived(groupLabel(data.terms ?? {}));
	/** Our own wording in the site's words: "Choose a student" at a school, "a customer" at a rental house. */
	const sw = (s: string) => siteWords(s, data.terms ?? {});
	const scopeWords: Record<string, string> = { group: 'Group', category: 'Category', model: 'Model' };
	const t = $derived(data.tried);
	// Each rule's name, help and values are our own wording: in the site's words. Names people typed (a group, a model)
	// are left as typed.
	const rules = $derived(data.rules.map((r) => ({ ...r, label: sw(r.label), help: sw(r.help), words: sw(r.words), exceptions: r.exceptions.map((x) => ({ ...x, words: sw(x.words) })) })));
	const groupsTitle = $derived(gl === 'Class or group' ? 'Classes and groups' : gl === 'Company or group' ? 'Companies and groups' : 'Groups');
	const changeWords: Record<string, string> = { return: ' (a later return)', lines: ' (gear added)', pickup: ' (hand over now)', borrower: ' (passed on)' };
</script>

<svelte:head><title>Rules • {data.program.name}</title></svelte:head>

<PageHeader title="Rules" crumbs={[{ href: '/admin/settings', label: 'Settings' }]}>
	{#snippet sub()}What a checkout may be: how long, how far ahead, how much. Each rule has a default for everyone and exceptions for a group, a category or a model. An exception replaces the default; when several apply, the strictest counts. Blank means no limit.{/snippet}
</PageHeader>

{#if !data.canEdit}<Notice tone="info"><p>You can read the rules. Only someone who may change settings can change them.</p></Notice>{/if}


<!-- Every rule on one sheet, as rows: its name and what it means on the left, what counts and its exceptions on the
     right. One look tells what each rule is set to; nothing is said twice. -->
<Card title="The rules" headingId="rules-h" as="div" class="rules-sheet">
{#each rules as r (r.key)}
	<section class="rule" aria-labelledby="rule-{r.key}">
		<div class="rule-name"><h3 id="rule-{r.key}">{r.label}</h3><p class="hint">{r.help}</p></div>
		<div class="rule-body">
		{#if f?.which === 'rule' && f.rule === r.key}<Notice tone={f.ok ? 'ok' : f.ask ? 'warn' : 'error'} focus><p>{sw(f.message ?? '')}</p>
			{#if f.ask}
				<form method="POST" action="?/{f.action}" use:enhance={busy}>
					<input type="hidden" name="rule" value={r.key} /><input type="hidden" name="sure" value="yes" />
					{#each Object.entries(f.ask) as [k, v] (k)}<input type="hidden" name={k} value={v} />{/each}
					<button class="btn">Save it anyway</button>
				</form>
			{/if}</Notice>{/if}
		{#if !data.canEdit}<p class="everyone">{r.toggle || r.on ? r.words : `Off (kept: ${r.words}${r.exceptions.length ? `, ${r.exceptions.length} ${r.exceptions.length === 1 ? 'exception' : 'exceptions'}` : ''})`}</p>{/if}
		{#if data.canEdit}
			<form method="POST" action="?/setDefault" use:enhance={busy} class="inline std">
				<input type="hidden" name="rule" value={r.key} />
				{#if r.toggle}
					<label class="choice"><input type="checkbox" name="value" value="1" checked={r.value === 1} /> On</label>
				{:else}
					<label class="choice" for="on-{r.key}"><input type="checkbox" id="on-{r.key}" name="on" value="yes" checked={r.on} /> On</label>
					<label for="d-{r.key}">Default ({r.unit})</label>
					<input id="d-{r.key}" type="number" name="value" min={r.key === 'longest' || r.key === 'items' || r.key === 'per_model' ? 1 : 0} max={r.max} value={r.value ?? ''} class="num" placeholder={r.least ? 'None' : 'No limit'} />
					
				{/if}
				<button class="btn quiet" aria-label="Save {r.label.toLowerCase()}">Save</button>
			</form>
		{/if}
		{#if r.scopes.length}
			{#if r.exceptions.length}
				<h4 class="h4">Exceptions</h4>
				<ul class="plain exceptions">
					{#each r.exceptions as x (x.scope + x.scopeId)}
						<li>
							<span>{scopeWords[x.scope]}: <strong>{x.name}</strong> • {x.words}</span>
							{#if data.canEdit}
								<form method="POST" action="?/removeException" use:enhance={busy} class="inline">
									<input type="hidden" name="rule" value={r.key} />
									<input type="hidden" name="for" value="{x.scope}:{x.scopeId}" />
									<button class="btn quiet small" aria-label="Remove the exception for {x.name}">Remove</button>
								</form>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
			{#if data.canEdit}
				<details open={f?.which === 'rule' && f.rule === r.key && !f.ok && !f.ask}>
					<summary>Add an exception<span class="sr-only">{' '}to {r.label.toLowerCase()}</span></summary>
					<form method="POST" action="?/addException" use:enhance={busy} class="field-set add">
						<input type="hidden" name="rule" value={r.key} />
						<div class="field"><label for="for-{r.key}">For</label>
							<LongMenu id="for-{r.key}" name="for" what="groups, categories and models" empty="Choose…" required groups={[
								...(r.scopes.includes('group') ? [{ label: gl, options: data.groups.map((g) => ({ value: `group:${g.id}`, label: g.name })) }] : []),
								...(r.scopes.includes('category') ? [{ label: 'Categories', options: data.categories.map((c) => ({ value: `category:${c.id}`, label: c.name })) }] : []),
								...(r.scopes.includes('model') ? [{ label: 'Models', options: data.models.map((m) => ({ value: `model:${m.id}`, label: m.name })) }] : [])
							].filter((g) => g.options.length)} />
						</div>
						<div class="field"><label for="ex-{r.key}">Exception ({r.unit})</label><input id="ex-{r.key}" type="number" name="value" min={r.key === 'longest' || r.key === 'items' || r.key === 'per_model' ? 1 : 0} max={r.max} class="num" /></div>
						<div class="field"><label class="check"><input type="checkbox" name="nolimit" value="yes" /> {r.least ? 'None for them' : 'No limit for them'}</label></div>
						<div class="field"><button class="btn quiet" aria-label="Add an exception to {r.label.toLowerCase()}">Add</button></div>
					</form>
				</details>
			{/if}
		{/if}
		</div>
	</section>
{/each}
</Card>

<Card title="Who may borrow what" headingId="only-h">
	<p class="hint">{sw(`Everything is lent to everyone, until you name a ${gl.toLowerCase()} here. A model with its own list goes by that one, not by its category’s. A kit follows the gear inside it.`)}</p>
	{#if f?.which === 'only'}<Notice tone={f.ok ? 'ok' : 'error'} focus><p>{f.message}</p></Notice>{/if}
	{#if data.only.length}
		<ul class="plain exceptions">
			{#each data.only as o (o.scope + o.scopeId)}
				<li>
					<span>{scopeWords[o.scope]}: <strong>{o.name}</strong> • only to</span>
					<ul class="plain names" aria-label="Who may borrow {o.name}">
						{#each o.groups as g (g.id)}
							<li>{g.name}
								{#if data.canEdit}
									<form method="POST" action="?/stopLending" use:enhance={busy}>
										<input type="hidden" name="for" value="{o.scope}:{o.scopeId}" /><input type="hidden" name="group" value={g.id} />
										<button class="btn quiet small" aria-label="Remove {g.name} from {o.name}">Remove</button>
									</form>
								{/if}
							</li>
						{/each}
					</ul>
				</li>
			{/each}
		</ul>
	{/if}
	{#if data.canEdit}
		{#if data.groups.length}
			<form method="POST" action="?/lendOnly" use:enhance={busy} class="field-set add">
				<div class="field"><label for="only-for">Lend</label>
					<LongMenu id="only-for" name="for" what="categories and models" empty="Choose…" required value={f?.which === 'only' && !f.ok ? (f.for ?? '') : ''} groups={[
						{ label: 'Categories', options: data.categories.map((c) => ({ value: `category:${c.id}`, label: c.name })) },
						{ label: 'Models', options: data.models.map((m) => ({ value: `model:${m.id}`, label: m.name })) }
					].filter((g) => g.options.length)} />
				</div>
				<div class="field"><label for="only-group">Only to</label>
					<LongMenu id="only-group" name="group" what="groups" empty="Choose…" required value={f?.which === 'only' && !f.ok ? (f.group ?? '') : ''} groups={[{ options: data.groups.map((g) => ({ value: g.id, label: g.name })) }]} />
				</div>
				<div class="field"><button class="btn quiet">Save</button></div>
			</form>
			<p class="hint">Choose the same gear again to add another {gl.toLowerCase()}.</p>
		{:else}
			<p class="muted">Add a {gl.toLowerCase()} below first.</p>
		{/if}
	{/if}
</Card>

{#if data.alsoAsked.length}
	<Card title="Plugins with their own rules" headingId="also-h">
		<p class="hint">These installed plugins ask their own rules of every checkout, beside the ones on this page. Their refusals are listed and can be allowed once the same way.</p>
		<ul class="plain also">
			{#each data.alsoAsked as p (p.id)}<li><a href="/admin/settings/plugins/{p.id}">{p.name}</a>{#if p.about}<span class="muted">{sw(p.about)}</span>{/if}</li>{/each}
		</ul>
	</Card>
{/if}

<Card title="Try a checkout" headingId="try-h">
	<p class="hint">{sw('Choose a borrower, some gear and the times: see which value of each rule counts, where it comes from, and whether the checkout would pass. Nothing is booked.')}</p>
	<form method="GET" action="#try-h" class="field-set try">
		<div class="field"><label for="t_borrower">{sw('Borrower')}</label>
			<LongMenu id="t_borrower" name="t_borrower" what={data.terms.borrowers.toLowerCase()} empty="Choose…" required value={data.tryValues.t_borrower} attrs={{ 'aria-invalid': t?.errors.t_borrower ? 'true' : undefined }} groups={[{ options: data.borrowers.map((b) => ({ value: b.id, label: `${b.name}${b.group_name ? ` (${b.group_name})` : ''}` })) }]} />
		</div>
		<div class="field"><label for="t_gear">Gear</label>
			<LongMenu id="t_gear" name="t_gear" what="gear" empty="Choose…" required value={data.tryValues.t_gear} attrs={{ 'aria-invalid': t?.errors.t_gear ? 'true' : undefined }} groups={[
				{ label: 'Models', options: data.models.map((m) => ({ value: `m_${m.id}`, label: m.name })) },
				{ label: 'Kits', options: data.kits.map((k) => ({ value: `k_${k.id}`, label: k.name })) }
			].filter((g) => g.options.length)} />
		</div>
		<div class="field"><label for="t_qty">How many</label>
			<input type="number" id="t_qty" name="t_qty" min="1" max="500" value={data.tryValues.t_qty} class="num" /></div>
		<div class="field"><label for="t_pickup">Pickup</label>
			<input type="datetime-local" id="t_pickup" name="t_pickup" value={data.tryValues.t_pickup} required /></div>
		<div class="field"><label for="t_return">Return</label>
			<input type="datetime-local" id="t_return" name="t_return" value={data.tryValues.t_return} required /></div>
		<div class="field"><label for="t_by">Made by</label>
			<select id="t_by" name="t_by">
				<option value="staff" selected={data.tryValues.t_by !== 'borrower'}>Staff at the counter</option>
				<option value="borrower" selected={data.tryValues.t_by === 'borrower'}>{sw('The borrower, online')}</option>
			</select>
		</div>
		<div class="field"><button class="btn">Try it</button></div>
	</form>
	{#if t}
		{#if Object.keys(t.errors).length}
			<Notice tone="error" focus><ul class="plain">{#each Object.values(t.errors) as e, i (i)}<li>{sw(e)}</li>{/each}</ul></Notice>
		{:else}
			<Notice tone={t.ok ? 'ok' : 'error'} focus><p><strong>{t.ok ? 'It would pass every rule.' : 'It would be refused.'}</strong> {t.ok ? '' : 'Someone who may allow a refused checkout once could still make it, with a reason.'}</p></Notice>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="table-wrap" tabindex="0" role="region" aria-label="Each rule for this checkout">
				<table class="data tried">
					<caption class="sr-only">Each rule for this checkout</caption>
					<thead><tr><th scope="col">Rule</th><th scope="col">Limit that applies</th><th scope="col">From</th><th scope="col">Result</th></tr></thead>
					<tbody>
						{#each t.rows as r, i (i)}
							<tr>
								<th scope="row">{sw(r.label)}</th>
								<td><span class="lab">Limit that applies:</span> {sw(r.value)}</td>
								<td><span class="lab">From:</span> {r.why}{#if r.lost}<span class="hint lost">{r.lost}</span>{/if}</td>
								<td>{#if r.skipped}<span class="muted">{sw(r.message)}</span>{:else if r.ok}<span class="pass">Passes</span>{:else}<span class="refuse">Refused:</span> {sw(r.message)}{/if}</td>
							</tr>
						{/each}
						{#each t.plugins as p, i (i)}
							<tr><th scope="row">{p.source} (plugin)</th><td colspan="2">Its own check</td><td><span class="refuse">Refused:</span> {p.reason}</td></tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	{/if}
</Card>


<Card title={groupsTitle} headingId="groups-h">
	<p class="hint">{sw(`Borrowers belong to one ${gl.toLowerCase()} each, chosen on their page. Rules can have exceptions for a ${gl.toLowerCase()}. Renaming one renames it on its borrowers; removing one leaves its borrowers with none.`)}</p>
	{#if f?.which === 'groups'}<Notice tone={f.ok ? 'ok' : 'error'} focus><p>{f.message}</p></Notice>{/if}
	{#if data.groups.length}
		<ul class="plain groups">
			{#each data.groupRows.rows as g, i (g.id)}
				<li id={moreId(i, data.groupRows.more)}>
					<span><strong>{g.name}</strong> <span class="muted">• {g.borrowers} {sw(g.borrowers === 1 ? 'borrower' : 'borrowers')}</span></span>
					{#if data.canEdit}
						<details>
							<summary>Change<span class="sr-only">{' '}{g.name}</span></summary>
							<form method="POST" action="?/renameGroup" use:enhance={busy} class="inline">
								<input type="hidden" name="id" value={g.id} />
								<label>New name <input type="text" name="name" value={g.name} maxlength="80" required /></label>
								<button class="btn quiet small">Rename</button>
							</form>
							<form method="POST" action="?/removeGroup" use:enhance={busy} class="inline">
								<input type="hidden" name="id" value={g.id} />
								<!-- A tick first, so a stray press removes nothing. -->
								<label class="choice"><input type="checkbox" name="sure" value="yes" required /> Yes, remove it: {g.borrowers} {sw(g.borrowers === 1 ? 'borrower loses' : 'borrowers lose')} this {gl.toLowerCase()}, and its exceptions go</label>
								<button class="btn quiet small danger" aria-label="Remove {g.name}">Remove</button>
							</form>
						</details>
					{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="muted">None yet.</p>
	{/if}
	{#if data.canEdit}
		<form method="POST" action="?/addGroup" use:enhance={busy} class="field-set add">
			<div class="field"><label for="new-group">New {gl.toLowerCase()}</label><input id="new-group" type="text" name="name" maxlength="80" required value={f?.which === 'groups' && !f.ok ? (f.name ?? '') : ''} /></div>
			<div class="field"><button class="btn quiet">Add the {gl.toLowerCase()}</button></div>
		</form>
	{/if}
</Card>

<Card title="Refused and allowed once" headingId="refusals-h">
	<p class="hint">What rules refused, and what someone allowed once anyway, with their reason. Each checkout’s page keeps its own.</p>
	<h3 class="h4">Allowed once</h3>
	{#if data.allowed.length}
		<ul class="plain refusals">
			{#each data.allowed as x (x.id)}
				<li>
					<span class="muted">{whenText(x.at)}</span>
					<strong>Allowed once</strong> by {x.staff || 'someone'}{#if x.bookingId}{' • '}<a href="/admin/bookings/{x.bookingId}">checkout #{x.bookingId}</a>{/if}{x.borrower ? ` for ${x.borrower}` : ''}{changeWords[String(x.data.change ?? '')] ?? ''}. Refused by {x.data.rules}. Reason: “{x.data.reason}”
				</li>
			{/each}
		</ul>
	{:else}
		<p class="muted">Nothing allowed once yet.</p>
	{/if}
	<h3 class="h4">Refused</h3>
	{#if data.refusals.length}
		<ul class="plain refusals">
			{#each data.refusals as x (x.id)}
				<li>
					<span class="muted">{whenText(x.at)}{x.times > 1 ? ` • ${x.times} times` : ''}</span>
					<strong>Refused</strong>{#if x.bookingId}{' • '}<a href="/admin/bookings/{x.bookingId}">checkout #{x.bookingId}</a>{/if} for {x.borrower || sw('a borrower')}{changeWords[String(x.data.change ?? '')] ?? ''}{x.staff ? `, by ${x.staff}` : sw(', by the borrower')}. {x.data.rules}: {x.data.said}
				</li>
			{/each}
		</ul>
		{#if data.refusals.length >= 15}<p><a href="?older={data.refusals.at(-1)?.id}#refusals-h">Show older</a></p>{/if}
	{:else}
		<p class="muted">Nothing refused yet.</p>
	{/if}
</Card>

<style>
	.inline > label:not(.choice) { display: flex; flex-direction: column; gap: var(--space-1); font-weight: 600; }
	.add { margin-top: var(--space-2); }
	.num { width: 7rem; }
	details > summary { padding-block: var(--space-2); }
	.rule { padding: var(--space-4) 0; border-top: 1px solid var(--line); }
	.rule:first-of-type { border-top: 0; padding-top: 0; }
	.rule h3 { margin: 0 0 var(--space-1); font-size: var(--text-md, 1rem); }
	.rule-name .hint { margin: 0; }
	.rule-body > :first-child { margin-top: 0; }
	.everyone { margin: 0; }
	@media (max-width: 39.99rem) {
		/* A phone: what it is and its tick, then the number and Save, each row edge to edge. */
		.inline.std:has(.num) { display: grid; grid-template-columns: minmax(0, 1fr) auto; }
		.std:has(.num) > .choice { grid-area: 1 / 2; justify-self: end; }
		.std .num { width: 100%; }
	}
	@media (min-width: 64rem) {
		/* Every rule's tick, name, number and button stand in the same columns all the way down. */
		.inline.std { display: grid; grid-template-columns: 3.5rem 9rem 7rem 8rem auto; justify-content: start; }
		.inline.std > .btn { grid-column: 5; }
		.rule { display: grid; grid-template-columns: 16rem minmax(0, 1fr); gap: var(--space-6); }
	}
	/* The tick, the number and the button share one middle line; a label over its box still sits on the row's foot. */
	.inline { align-items: center; }
	.inline .choice, .inline .choice:has(input:checked), .inline .choice:hover { background: none; box-shadow: none; }
	.inline:has(> label:not(.choice) > input) { align-items: end; }
	.inline .choice { margin: 0; padding: 0; min-height: var(--control-h); align-items: center; }
	.inline .choice input { margin: 0; min-height: 0; }
	details > summary { flex-wrap: wrap; }
	.inline { display: flex; flex-wrap: wrap; gap: var(--space-3); margin: var(--space-2) 0; }
	.exceptions li, .groups li { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); align-items: center; justify-content: space-between; padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	.exceptions .inline, .groups .inline { margin: 0; }
	.names { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.names li { padding: 0; border: 0; gap: var(--space-2); }
	.refusals li { padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	.pass { color: var(--ok); font-weight: 600; }
	.refuse { color: var(--err); font-weight: 600; }
	.h4 { font-size: var(--text-md, 1rem); margin: var(--space-4) 0 var(--space-2); }
	details { margin-top: var(--space-2); }
	.lost { display: block; }
	.tried tbody th { font-size: var(--text-md, 1rem); font-weight: 600; color: var(--text); }
	.lab { display: none; }
	.try .field { min-width: 0; max-width: 100%; }
	@media (pointer: coarse) { .btn, input:not([type='checkbox']), select { min-height: 2.75rem; } }
	.also li { display: flex; flex-direction: column; gap: var(--space-1); padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	/* At phone width each rule is a block: its name, then what counts, where from and the result, one under another. */
	@media (max-width: 40rem) {
		.tried thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
		.tried, .tried tbody, .tried tr, .tried th, .tried td { display: block; width: auto; }
		.tried tr { padding: var(--space-3); border-bottom: 1px solid var(--line); }
		.tried th, .tried td { border: 0; padding: var(--space-1) 0; }
		.lab { display: inline; font-weight: 600; }
	}
</style>
