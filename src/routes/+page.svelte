<script lang="ts">
	// The program's home page: a photo and a headline, dates to pick, what plugins add (packages, gear, hours), how it
	// works, and where to find it. Every part that has nothing to say is left out. Plain links and one plain form.
	import Icon from '$lib/components/Icon.svelte';
	import OpenHours from '$lib/components/OpenHours.svelte';
	import { FIND_US, rowsOf } from '$lib/home';
	let { data } = $props();
	const h = $derived(data.home);
	// With no photo and no gear to picture, the hours stand beside the headline: what a visitor came to find out.
	const hoursUp = $derived(!!h.hours && !h.photo && !h.gear);
	const openNow = $derived(hoursUp ? '' : (h.hours?.now ?? ''));
	// A return before the pick-up can't be picked: the box starts at the pick-up date as soon as one is chosen.
	let from = $state('');
	const reach = $derived(h.places.length > 0 || !!h.phone || !!h.email);
	const visit = $derived(reach || (!!h.hours && !hoursUp));
</script>

<svelte:head>
	<title>{h.headline === h.name ? h.name : `${h.name}: ${h.headline}`}</title>
	<meta name="description" content={h.words} />
	{#if data.canonical}<link rel="canonical" href={data.canonical} /><meta property="og:url" content={data.canonical} />{/if}
	<meta property="og:title" content={h.name} />
	<meta property="og:site_name" content={h.name} />
	<meta property="og:type" content="website" />
	<meta property="og:description" content={h.words} />
	{#if data.image}<meta property="og:image" content={data.image} />{/if}
	<meta name="twitter:card" content={data.image ? 'summary_large_image' : 'summary'} />
</svelte:head>

{#snippet phone(v: string)}{#if data.links[v]}<a href={data.links[v]}>{v}</a>{:else}{v}{/if}{/snippet}

<div class="home">
	{#if data.draft}
		<div class="draft" role="status">
			<div class="wrap">
				<p>{data.on ? 'This is how your home page will look. Visitors still see the one from before.' : 'In these changes the home page is off: visitors would get the staff sign-in, not this.'}</p>
				<form method="POST" action="/admin/settings/home?/publish"><button class="btn primary">Save it for everyone</button> <a class="btn quiet" href="/admin/settings/home">Keep editing</a></form>
			</div>
		</div>
	{/if}
	{#if h.notice}<div class="notice-line"><p class="wrap"><Icon name="info" /><span>{h.notice}</span></p></div>{/if}

	<header class="hero" class:has-pic={!!h.photo || !!h.gear} class:has-photo={!!h.photo} class:has-side={hoursUp} class:has-notice={!!h.notice}>
		{#if h.photo}<img class="pic-big cover keep-{h.keep}" src={h.photo.src} alt={h.photo.alt} width={h.photo.w} height={h.photo.h} fetchpriority="high" />{:else if h.gear}<div class="pic-big gear"><img src={h.gear.src} alt="" width={h.gear.w} height={h.gear.h} fetchpriority="high" /></div>{/if}
		<div class="wrap hero-in">
			<div class="lead">
				<h1 class:long={h.headline.length > 36} class:longer={h.headline.length > 60}>{h.headline}</h1>
				<p class="words">{h.words}</p>
				{#if openNow}<p class="now">{openNow}</p>{/if}
				{#if h.see || h.ask}<p class="acts">{#if h.see}<a class="btn primary" href={h.see.href}>{h.see.label}</a>{/if}{#if h.ask}{' '}<a class="btn {h.see ? 'quiet' : 'primary'}" href={h.ask.href}>{h.ask.label}</a>{/if}</p>{/if}
				{#if h.dates}
					<form method="GET" action={h.dates.href} class="dates" aria-labelledby="dates-h">
						<h2 id="dates-h">{h.dates.title}</h2>
						<div class="date-row">
							<div class="field"><label for="from">Pick-up date</label><input id="from" name="from" type="date" required min={h.dates.today || undefined} defaultValue={h.dates.from} onchange={(e) => (from = e.currentTarget.value)} aria-describedby={h.dates.hint ? 'dates-hint' : undefined} /></div>
							<div class="field"><label for="to">Return date</label><input id="to" name="to" type="date" required min={from || h.dates.from || h.dates.today || undefined} defaultValue={h.dates.to} aria-describedby={h.dates.hint ? 'dates-hint' : undefined} /></div>
							<button class="btn primary">{h.dates.button}</button>
						</div>
						{#if h.dates.hint}<p class="hint" id="dates-hint">{h.dates.hint}</p>{/if}
					</form>
				{/if}
			</div>
			{#if hoursUp && h.hours}
				<div class="hours-up"><h2>Opening hours</h2><OpenHours hours={h.hours} now /></div>
			{/if}
		</div>
	</header>

	{#each h.sections as s, i (i)}
		{@const rows = rowsOf(s.items.length, s.look === 'tiles' && !!s.more)}
		<section class="wrap" aria-labelledby="s{i}-h">
			<div class="s-head">
				<h2 id="s{i}-h">{s.title}</h2>
				{#if s.more && !rows.closed}<a class="more" href={s.more.href}>{s.more.label}</a>{/if}
			</div>
			{#if s.text}<p class="s-text">{s.text}</p>{/if}
			<ul class="{s.look === 'tiles' ? 'tiles' : 'cards'} across-{rows.across}" aria-labelledby="s{i}-h">
				{#each s.items as c, k (k)}
					{@const bare = !c.pictures?.length && s.items.some((x) => x.pictures?.length)}
					<li>
						{#if c.pictures?.length}<div class="pic" class:many={c.pictures.length > 1}>{#each c.pictures as p (p.src)}<img src={p.src} alt="" width={p.w} height={p.h} loading="lazy" decoding="async" />{/each}</div>{:else if bare}<div class="pic none" aria-hidden="true"><Icon name="camera" /></div>{/if}
						<div class="card-words">
							<h3>{#if c.href}<a href={c.href}>{c.title}</a>{:else}{c.title}{/if}</h3>
							{#if c.note}<p class="note">{c.note}</p>{/if}
							{#if c.text}<p class="text">{c.text}</p>{/if}
						</div>
					</li>
				{/each}
				{#if s.more && rows.closed}<li class="all"><div class="card-words"><h3><a href={s.more.href}>{s.more.label}</a></h3></div></li>{/if}
			</ul>
		</section>
	{/each}

	{#if h.steps.length}
		<section class="wrap" aria-labelledby="how-h">
			<div class="s-head"><h2 id="how-h">How it works</h2></div>
			<ol class="how">
				{#each h.steps as s, i (i)}<li><h3>{s.title}</h3>{#if s.text}<p>{s.text}</p>{/if}</li>{/each}
			</ol>
		</section>
	{/if}

	{#if visit}
		<section class="visit" id={FIND_US} aria-labelledby="visit-h">
			<div class="wrap">
				<div class="s-head"><h2 id="visit-h">{h.places.length ? 'Find us' : reach ? 'Get in touch' : 'Opening hours'}</h2></div>
				<div class="visit-cols">
					{#if reach}
						<div class="where">
							{#each h.places as p, i (i)}
								<address>{#if p.name}<strong>{p.name}</strong><br />{/if}{#each p.lines as l, k (k)}{#if k}<br />{/if}{l}{/each}{#if p.phone}<br />{@render phone(p.phone)}{/if}</address>
							{/each}
							{#if h.phone || h.email}
								<dl class="reach">
									{#if h.phone}<div><dt>Phone</dt><dd>{@render phone(h.phone)}</dd></div>{/if}
									{#if h.email}<div><dt>Email</dt><dd>{#if data.mail}<a href={data.mail}>{h.email}</a>{:else}{h.email}{/if}</dd></div>{/if}
								</dl>
							{/if}
						</div>
					{/if}
					{#if !hoursUp && h.hours}<OpenHours hours={h.hours} />{/if}
				</div>
			</div>
		</section>
	{/if}
</div>

<style>
	:global(.shell.front main:has(.home)) { max-width: none; padding: 0; }
	.wrap { max-width: 76rem; margin-inline: auto; padding-inline: var(--main-px); }
	.notice-line { background: var(--info-bg); color: var(--info); font-weight: var(--w-emph); }
	.notice-line p { display: flex; gap: var(--space-2); align-items: flex-start; padding-block: var(--space-2); margin-block: 0; }
	.notice-line :global(.icon) { flex: none; margin-top: 0.2em; }
	section { padding-block: var(--space-7); }
	section + section:not(.visit) { padding-top: 0; }

	/* The hero: one picture, and one panel with everything there is to do (the headline, whether it's open, the dates or the
	   buttons). From a tablet up, side by side, the picture off the right edge of the screen; on a phone the picture is on
	   top and the panel comes up over a photo's lower edge. With no picture, the hours stand beside the words. */
	.hero { background: var(--sidebar); border-bottom: 1px solid var(--line); }
	.hero-in { display: grid; gap: var(--space-7); align-items: center; padding-block: clamp(2.5rem, 6vw, 5rem); }
	.lead { min-width: 0; }
	h1 { font-size: clamp(2.25rem, 1.4rem + 3.6vw, 4rem); line-height: 1.05; letter-spacing: -0.03em; margin: 0 0 var(--space-3); max-width: 18ch; text-wrap: balance; overflow-wrap: break-word; }
	/* Only a word too long for the line gets a hyphen, where the browser can be told so. */
	@supports (hyphenate-limit-chars: 16 6 6) { h1 { hyphens: auto; hyphenate-limit-chars: 16 6 6; } }
	h1.long { font-size: clamp(1.625rem, 1.1rem + 2.4vw, 3rem); line-height: 1.1; letter-spacing: -0.02em; max-width: 24ch; }
	h1.longer { font-size: clamp(1.4rem, 1rem + 2vw, 2.5rem); max-width: 28ch; }
	.words { font-size: var(--text-lg); max-width: 46ch; margin: 0; color: var(--text); }
	@media (min-width: 60rem) { .has-side .hero-in { grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); } }

	.has-pic { position: relative; overflow: hidden; }
	.has-pic .hero-in { padding-block: var(--space-6); }
	/* A photo fills its place and is cut to it. A piece of gear is shown whole, its edges fading into a backdrop near its own. */
	.pic-big { display: block; width: 100%; height: clamp(9rem, 28svh, 16rem); object-fit: cover; background: var(--pic-bg); filter: var(--pic-dim); }
	.pic-big.gear { display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); place-items: center; overflow: hidden; background: linear-gradient(#ffffff 55%, #f1f1ef); }
	.gear img { display: block; width: auto; height: auto; max-width: 100%; max-height: 100%; mask-image: linear-gradient(90deg, transparent, #000 14%, #000 86%, transparent), linear-gradient(transparent, #000 14%, #000 86%, transparent); mask-composite: intersect; }
	.cover.keep-top { object-position: center top; }
	.cover.keep-bottom { object-position: center bottom; }
	@media (max-width: 39.99rem) {
		.cover { height: clamp(11rem, min(75vw, 34svh), 20rem); }
		.has-photo .hero-in { position: relative; margin: -1.5rem var(--space-3) 0; padding: var(--space-5) var(--space-4) var(--space-6); background: var(--sidebar); border-radius: var(--radius-card) var(--radius-card) 0 0; }
	}
	@media (min-width: 40rem) {
		.pic-big { position: absolute; inset: 0 0 0 auto; width: 38%; height: 100%; }
		.has-pic .lead { max-width: calc(62% - var(--space-5)); }
	}
	@media (min-width: 60rem) {
		.pic-big { width: 46%; }
		.has-pic .hero-in { padding-block: clamp(2.5rem, 6vw, 5rem); min-height: clamp(24rem, 56svh, 34rem); }
		.has-photo .hero-in { min-height: clamp(24rem, 56svh, 42rem); }
		.has-pic .lead { max-width: calc(54% - var(--space-6)); }
	}
	/* The smallest phones: the first date box is still on the first screen, with a notice on top too. */
	@media (max-height: 40rem) and (max-width: 29.99rem) {
		.pic-big { height: 7rem; }
		.has-notice .pic-big { height: 5rem; }
		.has-notice.has-photo .pic-big { height: 4rem; }
		.has-pic .hero-in { padding-top: var(--space-4); }
		.has-pic .dates { margin-top: var(--space-4); }
		/* A menu with a second row (a shop with locations) needs a little more room. */
		.has-notice.has-pic .hero-in { padding-top: var(--space-3); }
		.has-notice.has-pic .dates, .has-notice.has-pic .lead .now { margin-top: var(--space-2); }
		/* Two buttons take less room than two dates, so the photo keeps more. */
		.hero:not(:has(.dates)) .pic-big { height: 10rem; }
		.has-notice:not(:has(.dates)) .pic-big { height: 8rem; }
	}
	.lead .now { margin: var(--space-3) 0 0; }
	.acts { display: flex; flex-wrap: wrap; gap: var(--space-3); margin: var(--space-5) 0 0; }

	.draft { background: var(--info-bg); color: var(--info); }
	.draft .wrap { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-5); padding-block: var(--space-3); }
	.draft p { margin: 0; font-weight: var(--w-emph); }
	.draft form { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: 0; }

	.hours-up { background: var(--panel); border: 1px solid var(--card-line); border-radius: var(--radius-card); box-shadow: var(--card-shadow); padding: var(--space-5); }
	.hours-up h2 { font-size: var(--text-h3); margin: 0 0 var(--space-1); }

	.dates { margin-top: var(--space-6); }
	/* A phone on its side: the dates and their button on the first screen. */
	@media (max-height: 30rem) and (min-width: 40rem) {
		.pic-big { width: 34%; }
		.has-pic .hero-in { padding-block: var(--space-3); min-height: 0; }
		.has-pic .lead { max-width: 64%; }
		.has-pic .dates { margin-top: var(--space-2); }
		.has-pic .date-row .field { flex-basis: 8rem; }
		.has-pic .lead .now { margin-top: var(--space-1); }
		h1, h1.long, h1.longer { font-size: 1.75rem; max-width: none; margin-bottom: var(--space-1); }
		.hero-in { padding-block: var(--space-4); gap: var(--space-4); }
		.words { font-size: var(--text-md); max-width: none; }
		.has-side .dates { margin-top: var(--space-3); }
		.has-pic.has-notice .hero-in { padding-block: var(--space-2); }
		.has-pic.has-notice h1 { font-size: 1.375rem; }
		.has-pic.has-notice .words { font-size: var(--text-sm); }
	}
	.dates h2 { font-size: var(--text-h3); margin: 0 0 var(--space-2); }
	.date-row { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: flex-end; }
	.date-row .field { margin: 0; flex: 1 1 10rem; max-width: 15rem; min-width: 0; }
	.date-row input { width: 100%; }
	@media (max-width: 29.99rem) { .date-row .field { max-width: none; } }
	.dates .hint { margin: var(--space-3) 0 0; max-width: none; text-wrap: balance; }

	.s-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 var(--space-5); margin-bottom: var(--space-4); }
	.s-head h2 { font-size: clamp(1.5rem, 1.25rem + 1vw, 2rem); margin: 0; }
	.more { display: inline-flex; align-items: center; min-height: 44px; font-weight: var(--w-emph); }
	.s-text { margin: calc(var(--space-2) * -1) 0 var(--space-4); color: var(--muted); }
	ul, .how { list-style: none; margin: 0; padding: 0; }
	.cards, .tiles { display: grid; gap: var(--space-4); }
	/* As many across as fills the last row (rowsOf), from a tablet up; one or two are no wider than a third. */
	.cards, .tiles { grid-template-columns: minmax(0, 1fr); }
	@media (min-width: 40rem) {
		.across-1, .across-2, .across-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
		.across-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
		.across-5 { grid-template-columns: repeat(5, minmax(0, 1fr)); }
	}
	/* Five across on a tablet: narrower words, so "Accessories" stays one word. */
	@media (min-width: 40rem) and (max-width: 63.99rem) { .across-5 { gap: var(--space-3); } .across-5 .card-words { padding-inline: var(--space-2); } .across-5 h3 { font-size: var(--text-md); } }
	@media (min-width: 40rem) and (max-width: 63.99rem) { .cards.across-4 { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
	.cards li, .tiles li { position: relative; display: flex; flex-direction: column; min-width: 0; background: var(--panel); border: 1px solid var(--card-line); border-radius: var(--radius-card); box-shadow: var(--card-shadow); overflow: hidden; }
	/* The whole card opens its page; the link is its name. */
	li h3 a { color: var(--text); text-decoration: none; }
	li h3 a::after { content: ''; position: absolute; inset: 0; border-radius: inherit; }
	li:has(h3 a:hover) { border-color: var(--line-strong); }
	li:has(h3 a:hover) h3 a { text-decoration: underline; }
	li:has(h3 a:focus-visible) { outline: 3px solid var(--accent-ink); outline-offset: 2px; }
	li h3 a:focus-visible { outline: none; }
	.pic { aspect-ratio: 4 / 3; background: var(--pic-bg); display: grid; place-items: center; }
	.pic img { filter: var(--pic-dim); width: 100%; height: 100%; min-width: 0; min-height: 0; object-fit: contain; }
	/* No picture among pictures: the same quiet place the gear list has for it. */
	.pic.none { background: var(--quiet); color: var(--muted); font-size: 2.75rem; }
	/* Nothing to open: a label under its picture, not a card to press. */
	.cards li:not(:has(a)), .tiles li:not(:has(a)) { background: none; border-color: transparent; }
	.tiles li:not(:has(a)) .pic { border-radius: var(--radius-card); overflow: hidden; }
	.tiles li:not(:has(a)) .card-words { padding-inline: var(--space-1); }
	li.all h3 { font-size: var(--text-lg); }
	li.all { background: none; border-style: dashed; justify-content: center; }
	li.all h3 a { color: var(--accent-ink); }
	.pic.many { grid-template-columns: 1fr 1fr; gap: 2px; }
	/* On a phone a card is a row: its picture beside its words, so six of them are two screens, not five. */
	@media (max-width: 39.99rem) {
		.cards li, .tiles li { flex-direction: row; align-items: center; }
		.pic { flex: 0 0 7rem; align-self: stretch; aspect-ratio: auto; min-height: 5.25rem; }
		.tiles .pic { flex-basis: 5.5rem; min-height: 4.125rem; }
		li.all { justify-content: flex-start; }
		.tiles li.all::before { content: ''; flex: 0 0 5.5rem; min-height: 4.125rem; }
		.tiles li:not(:has(a)) .card-words { padding-inline: var(--space-4); }
		.pic.many { grid-auto-rows: minmax(0, 1fr); }
		.cards, .tiles { gap: var(--space-3); }
	}
	.card-words { min-width: 0; padding: var(--space-3) var(--space-4); display: flex; flex-direction: column; gap: var(--space-1); }
	.card-words h3, .card-words p { margin: 0; }
	.note { font-weight: var(--w-emph); font-variant-numeric: tabular-nums; color: var(--tertiary-ink); }
	.tiles .note { font-weight: var(--weight-regular); color: var(--muted); font-size: var(--text-sm); }
	.text { color: var(--muted); }

	.how { display: grid; gap: var(--space-5) var(--space-6); counter-reset: step; grid-template-columns: minmax(0, 1fr); }
	@media (min-width: 40rem) { .how { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
	.how li { counter-increment: step; border-top: 1px solid var(--line-strong); padding-top: var(--space-3); }
	.how h3 { margin: 0 0 var(--space-1); }
	.how h3::before { content: counter(step) '.\00a0'; color: var(--accent-ink); }
	.how p { margin: 0; color: var(--muted); }

	.visit { background: var(--sidebar); border-top: 1px solid var(--line); }
	.visit-cols { display: grid; gap: var(--space-6); grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); align-items: start; }
	address { font-style: normal; margin: 0 0 var(--space-4); overflow-wrap: anywhere; }
	.visit a { display: inline-flex; align-items: center; min-height: 44px; overflow-wrap: anywhere; }
	.reach { margin: 0; }
	.reach div { display: flex; flex-wrap: wrap; align-items: center; min-height: 44px; gap: 0 var(--space-3); }
	.reach dt { color: var(--muted); min-width: 4rem; }
	.reach dd { margin: 0; min-width: 0; }
	@media (min-width: 60rem) { .hours-up :global(table) { max-width: none; } }
	.now { font-weight: var(--w-emph); }
</style>
