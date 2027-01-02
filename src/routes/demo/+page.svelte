<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Card from '$lib/components/ui/Card.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import DemoFront from '$lib/components/DemoFront.svelte';
	let { data, form } = $props();
	const KINDS = {
		rental: { name: 'Rental house', icon: 'camera', area: 'resources', line: 'Day rates, quotes, invoices, a shop customers book from, deals, purchase orders and what each rental earns.' },
		school: { name: 'School', icon: 'book', area: 'learn', line: 'Students and classes, productions, training, rooms, agreements and the equipment room’s counter.' }
	} as const;
	const other = $derived(data.mine?.kind === 'rental' ? 'school' as const : 'rental' as const);
</script>

<svelte:head><title>Try Open CineCheck</title></svelte:head>

{#snippet start(kind: 'rental' | 'school', label: string, quiet = false)}
	<form method="POST" action="?/start" use:enhance={busy}>
		<input type="hidden" name="kind" value={kind} />{#if data.next}<input type="hidden" name="next" value={data.next} />{/if}
		<button class="btn" class:quiet>{label}</button>
	</form>
{/snippet}

<DemoFront over={!form?.message && !data.ended} note={data.note} title="Try Open CineCheck" subtitle="The free, open-source program for lending out equipment: what you own, who has it, what is booked, and what it earns. Made for rental houses and schools with cameras, sound and lights.">
{#if form?.message}<Notice tone="error" focus>{form.message}</Notice>
{:else if data.ended}<Notice tone="info">You have no demo open: it was never started, or it ended because nobody used it. Start one here.</Notice>{/if}

{#if data.mine}
	{@const mine = data.mine}
	<Card title="Your demo: {KINDS[mine.kind].name}" headingId="mine-h" weight="main">
		<p>Change anything you like: prices, settings, people, plugins. Only you see it.</p>
		<ul class="things">{#each mine.look as x (x.href)}<li><a href={x.href} data-sveltekit-reload>{x.label}</a></li>{/each}</ul>
	</Card>
	<Card title="Look around as somebody else" headingId="as-h">
		<p>Each person has their own role, so each sees their own part of the program.</p>
		<ul class="people">
			{#each mine.people as p (p.id)}
				<li><form method="POST" action="?/as" use:enhance={busy}>
					<input type="hidden" name="id" value={p.id} />
					<span><b>{p.name}</b> <span class="muted">{p.role}</span></span>
					{#if p.id === mine.me}<span class="muted">This is you now</span>{:else}<button class="btn quiet small" aria-label="Sign in as {p.name}, {p.role}">Sign in</button>{/if}
				</form></li>
			{/each}
		</ul>
		<p class="muted">Their password, if a page asks for it: <code>try the demo</code></p>
	</Card>
	<Card title="See what the others see" headingId="other-h">
		<ul class="things">
			<li><a href="/" data-sveltekit-reload>{mine.kind === 'rental' ? 'The website customers rent from' : 'The page students open'}</a></li>
			<li><a href="/demo/emails">Emails it would have sent{mine.mails ? ` (${mine.mails})` : ''}</a>. None is really sent: links and codes in them work from there.</li>
		</ul>
		{#if data.phone}
			<div class="phone">
				<svg class="qr" viewBox="-2 -2 {data.phone.n + 4} {data.phone.n + 4}" role="img" aria-label="QR code that opens your demo on a phone" shape-rendering="crispEdges"><rect x="-2" y="-2" width={data.phone.n + 4} height={data.phone.n + 4} fill="#fff" /><path d={data.phone.path} fill="#000" /></svg>
				<p>Open your demo on a phone too: point its camera here. The picture works for ten minutes. Whoever scans it is in your demo with you.</p>
			</div>
		{/if}
	</Card>
	<Card title="Start over" headingId="over-h" weight="quiet">
		<p>Starting over throws away what you changed.</p>
		<div class="acts">
			{@render start(mine.kind, `A new ${KINDS[mine.kind].name.toLowerCase()}`, true)}
			{@render start(other, `Try a ${KINDS[other].name.toLowerCase()} instead`, true)}
			<form method="POST" action="?/end" use:enhance={busy}><button class="btn quiet">I’m done, delete it</button></form>
		</div>
	</Card>
{:else}
	<div class="kinds">
		{#each ['rental', 'school'] as const as kind (kind)}
			<Card title={KINDS[kind].name} headingId="{kind}-h" icon={KINDS[kind].icon} area={KINDS[kind].area} class="kind"><p>{KINDS[kind].line}</p>{@render start(kind, `Try a ${KINDS[kind].name.toLowerCase()}`)}</Card>
		{/each}
	</div>
{/if}
<Card title="Good to know" headingId="know-h" weight="quiet">
	<ul class="know">
		{#if !data.mine}<li>You get a copy of your own to change as you like, with made-up people, gear and bookings.</li>{/if}
		<li>Nobody else sees your copy. It is deleted when you haven’t used it for {data.minutes === 60 ? 'an hour' : `${data.minutes} minutes`}, after twelve hours, or when this server restarts.</li>
		<li>Nothing leaves this server: no emails, no payments, no messages to other programs.</li>
		<li>Please don’t type in real people’s details or real passwords. Made-up ones work as well.</li>
		<li>Open CineCheck is free and open source. <a href={data.source}>Get it and run your own</a>.</li>
	</ul>
</Card>
</DemoFront>

<style>
	.kinds { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); gap: 0 var(--space-4); }
	/* The two buttons stand on one line, whichever text is longer. */
	.kinds :global(.kind) { display: flex; flex-direction: column; }
	.kinds form { margin-top: auto; }
	.things { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
	.know { margin: 0; padding-inline-start: var(--space-4); display: grid; gap: var(--space-2); }
	.people { list-style: none; margin: 0 0 var(--space-3); padding: 0; }
	.people form { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); min-height: var(--target); padding-block: var(--space-2); border-block-end: 1px solid var(--line); }
	.people .btn { flex: none; white-space: nowrap; }
	.people b { margin-inline-end: var(--space-2); }
	.phone { display: flex; flex-wrap: wrap; gap: var(--space-4); align-items: center; margin-block-start: var(--space-4); }
	.phone p { flex: 1 1 14rem; margin: 0; }
	.qr { width: 9rem; height: 9rem; border-radius: var(--radius-sm, 4px); }
	.acts { display: flex; flex-wrap: wrap; gap: var(--space-3); }
</style>
