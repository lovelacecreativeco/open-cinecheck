<script lang="ts">
	// Goals, alerts, and what is sent by itself: what stands now first, then a form for the next one.
	import { enhance } from '$lib/enhance';
	import { page } from '$app/state';
	import { at } from '$lib/addresses';
	import LongMenu from '$lib/components/LongMenu.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import type { GoalNow } from './goals.ts';
	type Choice = { value: string; label: string };
	type Figure = { key: string; label: string; section: string; unit: string; now: boolean };
	type Alert = { id: number; words: string; value: string; state: 'pending' | 'calm' | 'alerting' | 'error' | 'paused'; note: string; since: string; checked: string; to: string; may: boolean };
	type Send = { id: number; what: string; when: string; days: string; format: string; to: string; on: boolean };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(
		data as {
			barred: boolean; admin: boolean; me: number; email: boolean; chosen: string; figures: Figure[]; over: Choice[]; how: Choice[];
			spans: Choice[]; against: Choice[]; staff: Array<{ id: number; name: string }>; goals: GoalNow[]; alerts: Alert[]; sends: Send[];
			groups: Array<{ label: string; options: Choice[] }>; freqs: Choice[]; weekdays: Choice[]; hours: Choice[];
			runs: Array<{ at: string; what: string; now: boolean; sent: number; status: string }>
		}
	);
	const what = $derived(form?.what as string | undefined), errors = $derived((form?.errors ?? {}) as Record<string, string>), typed = $derived((form?.values ?? {}) as Record<string, string>);
	const val = (f: string, k: string, usual = '') => (what === f ? (typed[k] ?? usual) : usual);
	const err = (f: string, k: string) => (what === f ? errors[k] : undefined);
	const sections = (list: Figure[]) => [...new Set(list.map((f) => f.section))].map((s) => ({ label: s, options: list.filter((f) => f.section === s).map((f) => ({ value: f.key, label: f.label })) }));
	const STATE: Record<Alert['state'], [string, string]> = {
		pending: ['Not looked at yet', ''], calm: ['Quiet', ''], alerting: ['Over the line', 'warn'], error: ['Not working', 'error'],
		paused: ['Paused', '']
	};
	const RUN: Record<string, string> = { sent: 'Sent', partly: 'Sent to some', failed: 'Not sent', sending: 'Sending' };
	const unit = (key: string) => d.figures?.find((f) => f.key === key)?.unit ?? 'count';
	const ask = (k: string) => page.url.searchParams.get(k) ?? '';
	let goalOf = $derived(val('goal', 'figure', d.chosen)),
		alertOf = $derived(val('alert', 'figure', d.chosen)),
		how = $derived(val('alert', 'how', 'above')),
		freq = $derived(val('send', 'freq', 'weekly'));
	const change = $derived(how === 'rises' || how === 'falls'), isNow = $derived(!!d.figures?.find((f) => f.key === alertOf)?.now);
	const IN: Record<string, string> = { money: 'an amount, such as 12,000', percent: 'percent', hours: 'hours', days: 'days', count: 'a number' };
	/** A form that was taken starts afresh, folded. */
	const fresh = $derived(form?.ok ? form : 'typing');
	const open = (f: string) => what === f && form?.ok === false;
</script>

{#snippet bad(f: string, k: string)}{#if err(f, k)}<p class="field-error" id="{f}-{k}-e">{err(f, k)}</p>{/if}{/snippet}
{#snippet pick(f: string, name: string, label: string, list: Choice[], usual: string)}
	<div class="field"><label for="{f}-{name}">{label}</label><select id="{f}-{name}" {name} aria-invalid={err(f, name) ? 'true' : undefined} aria-describedby={err(f, name) ? `${f}-${name}-e` : undefined}>{#each list as o (o.value)}<option value={o.value} selected={o.value === val(f, name, usual)}>{o.label}</option>{/each}</select>{@render bad(f, name)}</div>
{/snippet}
{#snippet people(f: string)}
	<fieldset class="field"><legend>{f === 'send' ? 'Who gets it' : 'Who is told'}</legend><div class="people">{#each d.staff as s (s.id)}<label class="check"><input type="checkbox" name="to_{s.id}" value="yes" checked={what === f ? typed[`to_${s.id}`] === 'yes' : s.id === d.me} /> {s.name}</label>{/each}</div>{@render bad(f, 'to')}</fieldset>
{/snippet}

<PageHeader title="Tracking" subtitle="Goals to reach, alerts when a figure crosses a line, and reports that are sent by themselves." />

{#if d.barred}
	<EmptyState title="Reports aren’t open to your role">An administrator can allow them under Settings → Staff, on your role.</EmptyState>
{:else}
{#if form?.message}<Notice tone={form.ok === false ? 'error' : 'ok'} focus>{form.message}</Notice>{/if}

<Card title="Goals" headingId="goals">
	{#if d.goals.length}
		<ul class="goals">{#each d.goals as g (g.id)}<li>
			<div class="top"><span>{#if g.report}<a href={at(`/p/dashboards/report?name=${g.report}&figure=${g.figure}&span=this_${g.every}`)}>{g.label}</a>{:else}<strong>{g.label}</strong>{/if}{' '}<span class="muted">{g.period}</span></span>
				{#if d.admin}<form method="POST" action="?/dropGoal" use:enhance><input type="hidden" name="id" value={g.id} /><button class="btn quiet small">Remove{' '}<span class="visually-hidden">the goal for {g.label}, {g.period}</span></button></form>{/if}</div>
			<p class="num-line"><strong>{g.shown}</strong> <span class="muted">{g.most ? 'of at most' : 'of'} {g.target_shown}</span></p>
			<svg class="track-bar {g.state}" aria-hidden="true"><rect class="track" width="100%" height="100%" rx="4" /><rect width="{Math.min(100, Math.max(0, g.share * 100))}%" height="100%" rx="4" /></svg>
			<p class="muted small">{g.words.replace(`. ${g.period}`, '')}</p>
		</li>{/each}</ul>
	{:else}<EmptyState inline>No goals yet.{d.admin ? '' : ' An administrator sets them.'}</EmptyState>{/if}
	{#if d.admin}
		{#key fresh}<Fold id="new-goal" title="Set a goal" open={open('goal') || (!!d.chosen && page.url.hash === '#new-goal')} level={3}>
			<form method="POST" action="?/goal" use:enhance class="fields-grid">
				<div class="field"><label for="goal-figure">Figure</label><LongMenu id="goal-figure" name="figure" what="figures" groups={sections(d.figures.filter((f) => !f.now))} value={goalOf} empty="Choose…" attrs={{ onchange: (e: Event) => (goalOf = (e.currentTarget as HTMLSelectElement).value) }} />{@render bad('goal', 'figure')}</div>
				{@render pick('goal', 'every', 'For', d.over, 'month')}
				<div class="field"><label for="goal-target">How much <span class="muted">({IN[unit(goalOf)]})</span></label><input id="goal-target" name="target" inputmode="decimal" maxlength="30" value={val('goal', 'target')} aria-invalid={err('goal', 'target') ? 'true' : undefined} />{@render bad('goal', 'target')}</div>
				<div class="field"><label class="check"><input type="checkbox" name="most" value="yes" checked={val('goal', 'most') === 'yes'} /> Stay under it (late returns, costs)</label></div>
				<p class="actions"><button class="btn">Set the goal</button></p>
			</form>
		</Fold>{/key}
	{/if}
</Card>

<Card title="Alerts" headingId="alerts">
	{#if d.alerts.length}
		<ul class="lines">{#each d.alerts as a (a.id)}<li>
			<div><strong>{a.words}</strong>{' '}<span class="pill {STATE[a.state][1]}">{STATE[a.state][0]}</span>
				<p class="muted small">{a.checked && a.value ? `${a.value} at ${a.checked}. ` : ''}{a.state === 'alerting' && a.since ? `Since ${a.since}. ` : ''}Tells {a.to || 'nobody'}.</p>
				{#if a.note}<p class="field-error">{a.note}</p>{/if}</div>
			{#if a.may}<div class="do"><form method="POST" action="?/toggleAlert" use:enhance><input type="hidden" name="id" value={a.id} /><input type="hidden" name="on" value={a.state === 'paused' ? 'yes' : 'no'} /><button class="btn quiet small">{a.state === 'paused' ? 'Turn on' : 'Pause'}<span class="visually-hidden">: {a.words}</span></button></form><form method="POST" action="?/dropAlert" use:enhance><input type="hidden" name="id" value={a.id} /><button class="btn quiet small">Remove<span class="visually-hidden">: {a.words}</span></button></form></div>{/if}
		</li>{/each}</ul>
	{:else}<EmptyState inline>No alerts yet. One tells you when a figure goes over or under a line.</EmptyState>{/if}
	{#key fresh}<Fold id="new-alert" title="Set an alert" open={open('alert') || (!!d.chosen && page.url.hash !== '#new-goal')} level={3}>
		<form method="POST" action="?/alert" use:enhance>
			<div class="fields-grid">
				<div class="field"><label for="alert-figure">When this figure</label><LongMenu id="alert-figure" name="figure" what="figures" groups={sections(d.figures)} value={alertOf} empty="Choose…" attrs={{ onchange: (e: Event) => (alertOf = (e.currentTarget as HTMLSelectElement).value) }} />{@render bad('alert', 'figure')}</div>
				<div class="field"><label for="alert-how">Does this</label><select id="alert-how" name="how" bind:value={how}>{#each d.how as o (o.value)}<option value={o.value}>{o.label.charAt(0).toUpperCase() + o.label.slice(1)}</option>{/each}</select>{@render bad('alert', 'how')}</div>
				<div class="field"><label for="alert-than">This much <span class="muted">({change ? 'percent' : IN[unit(alertOf)]})</span></label><input id="alert-than" name="than" inputmode="decimal" maxlength="30" value={val('alert', 'than')} aria-invalid={err('alert', 'than') ? 'true' : undefined} />{@render bad('alert', 'than')}</div>
				<div class="field" class:off={isNow}><label for="alert-span">Counted over</label><select id="alert-span" name="span">{#each d.spans as o (o.value)}<option value={o.value} selected={o.value === val('alert', 'span', '30')}>{o.label}</option>{/each}</select>{@render bad('alert', 'span')}</div>
				<div class="field" class:off={!change}><label for="alert-was">Against</label><select id="alert-was" name="was">{#each d.against as o (o.value)}<option value={o.value} selected={o.value === val('alert', 'was', 'before')}>{o.label}</option>{/each}</select></div>
			</div>
			{#if d.admin}{@render people('alert')}{:else}<p class="muted small">You are the one it tells.</p>{/if}
			<p class="hint">It speaks once when the line is crossed, on the bell, and again only after the figure has been back. An email with it is turned on under <a href="/admin/settings/email/automatic">Automatic emails</a>, and a workflow can start from it.</p>
			<p class="actions"><button class="btn">Set the alert</button></p>
		</form>
	</Fold>{/key}
</Card>

{#if d.admin}
<Card title="Sent by themselves" headingId="sends">
	{#if !d.email}<Notice tone="warn">Email is off, so nothing is sent. Choose how to send it under <a href="/admin/settings/email">Settings → Email</a>.</Notice>{/if}
	{#if d.sends.length}
		<ul class="lines">{#each d.sends as s (s.id)}<li>
			<div><strong>{s.what}</strong>{#if !s.on}{' '}<span class="pill">Paused</span>{/if}<p class="muted small">{s.when}. {s.days}, as a {s.format}. To {s.to || 'nobody'}.</p></div>
			<div class="do"><form method="POST" action="?/sendNow" use:enhance><input type="hidden" name="id" value={s.id} /><button class="btn quiet small">Send now<span class="visually-hidden">: {s.what}</span></button></form><form method="POST" action="?/toggle" use:enhance><input type="hidden" name="id" value={s.id} /><button class="btn quiet small">{s.on ? 'Pause' : 'Turn on'}<span class="visually-hidden">: {s.what}</span></button></form><form method="POST" action="?/remove" use:enhance><input type="hidden" name="id" value={s.id} /><button class="btn quiet small">Delete<span class="visually-hidden">: {s.what}</span></button></form></div>
		</li>{/each}</ul>
	{:else}<EmptyState inline>Nothing is sent by itself yet.</EmptyState>{/if}
	{#key fresh}<Fold id="new-send" title="Schedule one" open={open('send') || !!ask('report')} level={3}>
		<form method="POST" action="?/add" use:enhance>
			<div class="fields-grid">
				<div class="field"><label for="send-report">Report or dashboard</label><LongMenu id="send-report" name="report" what="reports" groups={d.groups} value={val('send', 'report', ask('report'))} empty="Choose…" />{@render bad('send', 'report')}</div>
				{@render pick('send', 'span', 'Days in it', d.spans, '7')}
				{@render pick('send', 'format', 'As', [{ value: 'pdf', label: 'PDF, to read or print' }, { value: 'csv', label: 'CSV, for a spreadsheet' }], 'pdf')}
				<div class="field"><label for="send-freq">How often</label><select id="send-freq" name="freq" bind:value={freq}>{#each d.freqs as o (o.value)}<option value={o.value}>{o.label}</option>{/each}</select>{@render bad('send', 'freq')}</div>
				<div class="field" class:off={freq !== 'weekly'}><label for="send-weekday">On</label><select id="send-weekday" name="weekday">{#each d.weekdays as o (o.value)}<option value={o.value} selected={o.value === val('send', 'weekday', '1')}>{o.label}</option>{/each}</select></div>
				<div class="field" class:off={freq !== 'monthly'}><label for="send-monthday">On day</label><input type="number" id="send-monthday" name="monthday" min="1" max="28" value={val('send', 'monthday', '1')} />{@render bad('send', 'monthday')}</div>
				{@render pick('send', 'hour', 'At', d.hours, '8')}
			</div>
			{@render people('send')}
			<p class="hint">Each person gets what they may see themselves. One that was missed (the server was off all day) isn’t sent later.</p>
			<p class="actions"><button class="btn">Schedule it</button></p>
		</form>
	</Fold>{/key}
	{#if d.runs.length}<Fold id="runs" title="What was sent" note="{d.runs.length} latest" level={3}><div class="table-wrap"><table><caption class="visually-hidden">What was sent</caption><thead><tr><th scope="col">When</th><th scope="col">What</th><th scope="col">How it went</th></tr></thead><tbody>{#each d.runs as r, i (i)}<tr><td>{r.at}</td><td>{r.what}{#if r.now}{' '}<span class="muted">(by hand)</span>{/if}</td><td>{RUN[r.status] ?? r.status}{#if r.sent}{' '}<span class="muted">to {r.sent}</span>{/if}</td></tr>{/each}</tbody></table></div></Fold>{/if}
</Card>
{/if}
{/if}

<style>
	.goals { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 17rem), 1fr)); gap: var(--space-5); margin: 0 0 var(--space-4); padding: 0; list-style: none; }
	.top { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
	.top form, .do form { flex: none; margin: 0; }
	.num-line { margin: 0; }
	.num-line strong { font-size: var(--text-xl); font-variant-numeric: tabular-nums; }
	.track-bar { display: block; width: 100%; height: 8px; margin: var(--space-1) 0; }
	.track-bar rect { fill: var(--accent); }
	.track-bar.reached rect { fill: var(--ok); }
	.track-bar.over rect { fill: var(--err); }
	.track-bar .track { fill: var(--quiet) !important; }
	.small { margin: 0; font-size: var(--text-sm); }
	.lines { margin: 0 0 var(--space-4); padding: 0; list-style: none; }
	.lines li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-4); padding: var(--space-3) 0; border-bottom: 1px solid var(--line); }
	.lines li > div:first-child { flex: 1 1 18rem; min-width: 0; }
	.do { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.people { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-5); }
	.check { display: inline-flex; gap: var(--space-2); align-items: center; font-weight: var(--weight-regular); }
	@media (scripting: enabled) { .off { display: none; } }
</style>
