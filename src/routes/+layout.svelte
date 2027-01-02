<script lang="ts">
	import { js } from '$lib/js-on.svelte';
	import '../app.css';
	import { onMount, tick, untrack } from 'svelte';
	import { enhance } from '$lib/enhance';
	import { afterNavigate } from '$app/navigation';
	import { sideways } from '$lib/side-page';
	import ThemePicker from '$lib/components/ThemePicker.svelte';
	import DemoBar from '$lib/components/DemoBar.svelte';
	import Icon, { iconNamed } from '$lib/components/Icon.svelte';
	import { setZone } from '$lib/format';
	import { page } from '$app/state';
	import { pulse } from '$lib/motion';
	import { FOLD_AT, MENU_AREAS, menuOf, placeUnder, readFolds, sectionOpen, writeFolds, type MenuArea, type MenuLink } from '$lib/left-bar';
	import FindBox from '$lib/components/FindBox.svelte';
	import { lower } from '$lib/terms';
	import type { SiteLink } from '$lib/plugin-api';
	import { at } from '$lib/addresses';
	let { data, children } = $props();
	// Dates read in the program's zone in the browser too, before any child renders.
	$effect.pre(() => setZone(data.timeZone));
	untrack(() => setZone(data.timeZone));
	const t = $derived(data.terms);
	const pubBrand = $derived((page.data as { brand?: { name: string; href: string } | null }).brand ?? null);
	// The program's front (home page, shop, customer accounts): its menu on top, for staff too, with the way back.
	const site = $derived(page.error?.site ?? (page.data as { site?: { menu: SiteLink[]; home: string | null } | null }).site ?? null);
	// A page made for somebody else (an invoice's link): staff see what they see, with one line that says so.
	const pub = $derived(data.path.startsWith('/pub/'));
	const staffBack = $derived((page.data as { staffBack?: { label: string; href: string } | null }).staffBack ?? null);
	/** On a demo server every page a visitor sees has its bar: in their copy, and on the pages where they choose one. */
	const demoBar = $derived(!!data.demo || (data.demo === null && data.path.startsWith('/demo')));
	const inside = $derived(!!data.staff && !data.kiosk && !site && !pub);
	// Dates chosen on the way (?from=…&to=…, as the home page's own boxes send them) go back home with the visitor.
	const siteHome = $derived.by(() => {
		const d = ['from', 'to'].map((k) => page.url.searchParams.get(k) ?? '');
		return site?.home && d.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)) ? `${site.home}?from=${d[0]}&to=${d[1]}` : site?.home;
	});
	const siteHere = $derived((site?.menu ?? []).map((l) => l.href.split('?')[0]).filter((h) => data.path === h || data.path.startsWith(h + '/')).sort((a, b) => b.length - a.length)[0]);
	// Links a plugin just installed on this page added: marked New in words (and a soft pulse) until the next page.
	const fresh = $derived(new Set<string>(((page.form as { newMenu?: unknown } | null)?.newMenu as string[] | undefined) ?? []));
	// The left bar (src/lib/left-bar.ts): the areas, what each holds for this person, and the one this page is in. On a desk
	// screen the bar shows the areas by name and the menu beside it the current area's pages; on a phone the Menu button
	// opens the areas, each folding out its pages (DESIGN.md, "The shell").
	type Area = Omit<MenuArea, 'key'> & { key: string };
	const areas = $derived.by<Area[]>(() => {
		const held = menuOf([
			...data.menu,
			...(data.front ? [{ href: '/', label: 'See your home page', icon: 'home', group: 'account', place: 'last' } as MenuLink] : []),
			...(data.bell ? [{ href: data.bell.href, label: data.bell.label, icon: 'bell', group: 'account' } as MenuLink] : [])
		]);
		const one = (key: string, links: Array<{ href: string; label: string; icon: string }>): Area => {
			const m = MENU_AREAS.find((x) => x.key === key)!, own = links.map((l): MenuLink => ({ ...l, group: 'program' }));
			return { key, label: m.label, icon: m.icon, foot: 'foot' in m && m.foot, links: own, sections: [{ key, label: m.label, links: own }] };
		};
		const all = new Map<string, Area>([['home', one('home', [{ href: '/admin', label: 'Home', icon: 'home' }])], ['learn', one('learn', data.guides)], ...held.map((g): [string, Area] => [g.key, g])]);
		return MENU_AREAS.flatMap((m) => all.get(m.key) ?? []);
	});
	const main = $derived(areas.filter((g) => !g.foot)), foot = $derived(areas.filter((g) => g.foot));
	// The current page is the longest link it falls under (Hours is under Time clock's address).
	// A plugin's page that says which page is above it (a quote: Quotes) lights that one's entry.
	const above = $derived((page.data as { pageData?: { up?: { href?: string } } }).pageData?.up?.href);
	const place = $derived(placeUnder(areas.flatMap((g) => g.links), data.path, data.search, above && at(above)));
	const here = (href: string) => href === place?.href;
	// What stands beneath a link folds out under it: open on the page somebody is on, and otherwise as they left it on this
	// device (a cookie, so the server draws it that way). Without JavaScript it still folds, and isn't remembered.
	let folds = $state(untrack(() => readFolds(data.folds)));
	const unfolded = (key: string, busy: boolean) => folds[key] ?? busy;
	// On a phone every page is one line until its views are asked for: all of them open made the menu six screens long.
	const subOpen = (l: MenuLink) => unfolded(l.href, here(l.href) && !handy) || (l.sub ?? []).some((x) => fresh.has(x.href));
	function fold(e: Event, key: string, open: boolean) {
		e.preventDefault();
		const { [key]: _was, ...rest } = folds;
		folds = { ...rest, [key]: !open };
		document.cookie = `cc_menu=${writeFolds(folds)}; path=/; max-age=31536000; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`;
	}
	// The area the page belongs to: the one holding the current link; a page in no menu (Find, today on paper) is Home's,
	// and any other the counter's.
	const area = $derived(areas.find((g) => g.links.some((l) => here(l.href)))?.key ?? (/^\/admin\/(find|paper)/.test(data.path) ? 'home' : 'operations'));
	// What is waiting for this person, by the link it belongs to, and in all.
	const waitingAt = $derived(new Map<string, number>((data.waiting ?? []).map((w: { href: string; count: number }) => [w.href, w.count])));
	const waitTotal = $derived((data.waiting ?? []).reduce((n: number, w: { count: number }) => n + w.count, 0));
	const isNew = (l: MenuLink) => fresh.has(l.href) || (l.sub ?? []).some((x) => fresh.has(x.href));
	/** What waits at a link, and beneath it. */
	const waits = (l: MenuLink) => (waitingAt.get(l.href) ?? 0) + (l.sub ?? []).reduce((n, x) => n + (x.href === l.href ? 0 : (waitingAt.get(x.href) ?? 0)), 0);
	const busy = (l: MenuLink) => here(l.href) || isNew(l) || !!waits(l);
	const areaWait = (g: Area) => g.links.reduce((n, l) => n + waits(l), 0);
	const areaNew = (g: Area) => g.links.some(isNew);
	// A link just installed in another area shows at the top of this one's menu on a desk screen, marked New, so the
	// person who installed it sees where it went and can open it from here.
	const justAdded = $derived(
		areas.filter((g) => g.key !== area).flatMap((g) =>
			g.links.flatMap((l): MenuLink[] => [l, ...(l.sub ?? []).filter((x) => x.href !== l.href).map((x) => ({ ...l, ...x }))].filter((x) => fresh.has(x.href)).map(({ sub: _sub, ...x }) => x)))
	);
	// Home needs no menu beside it: its one page has the whole width.
	const solo = $derived(area === 'home' && !justAdded.length);
	let finding = $state(false);
	// A Mac names the key that opens Find by its own sign.
	let apple = $state(false);
	onMount(() => { apple = /Mac|iPhone|iPad/.test(navigator.platform); });
	/** Outside the staff pages Ctrl K goes to the page's own search, where it has one (the shop's list). */
	function search(e: KeyboardEvent) {
		if (inside || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return;
		const box = [...document.querySelectorAll<HTMLInputElement>('#main input[type="search"]')].find((x) => x.checkVisibility());
		if (box) { e.preventDefault(); box.focus(); box.select(); }
	}
	// Pointing at an area in the left bar shows its pages beside it, without going there: any page is then one press away.
	// A short wait each way, so crossing the bar on the way to something else changes nothing. A mouse only: a tap opens
	// the area's first page, and its menu with it.
	let peek = $state<string | null>(null);
	let peekTimer: ReturnType<typeof setTimeout> | undefined;
	const shownArea = $derived(peek ?? area);
	function look(e: PointerEvent, key: string | null, wait = 120) {
		if (e.pointerType !== 'mouse') return;
		clearTimeout(peekTimer);
		peekTimer = setTimeout(() => { peek = key === area || key === 'home' ? null : key; }, wait);
	}
	/** The same with the keyboard: the right arrow on an area goes into its pages, the left arrow or Escape back to it. */
	async function into(e: KeyboardEvent, key: string) {
		if (e.key !== 'ArrowRight' || key === 'home' || !menu) return;
		e.preventDefault();
		clearTimeout(peekTimer);
		peek = key === area ? null : key;
		await tick();
		menu.querySelector<HTMLElement>('.is-area a[href]')?.focus();
	}
	function backOut(e: KeyboardEvent) {
		if ((e.key !== 'ArrowLeft' && e.key !== 'Escape') || !(e.target instanceof HTMLAnchorElement) || !menu?.contains(e.target) || !wide()) return;
		const from = sideEl?.querySelector<HTMLElement>(`.rail a[data-area="${shownArea}"]`);
		if (!from) return;
		e.preventDefault();
		from.focus();
		stopLooking();
	}
	const stay = () => clearTimeout(peekTimer);
	const stopLooking = () => { clearTimeout(peekTimer); peek = null; };
	// A wide logo would be a few pixels tall over the narrow bar: the program's initials stand there instead.
	let logoW = $state(0), logoH = $state(0);
	const longLogo = $derived(logoH > 0 && logoW / logoH > 2);
	// The left bar is icons only, each with its name beside it while it is pointed at; the button at its foot shows the names
	// for good on this device. The server draws it as chosen, so nothing moves when a page opens.
	let chosen = $state<boolean | null>(null);
	const names = $derived(chosen ?? data.bar);
	/** On a phone every area shows its pages until somebody folds it, so any page is Menu and one press. The guides stay
	 *  folded: they are read now and then, and are many. */
	let handy = $state(false); // A narrow screen, or one nothing can point at: then nothing in the menu starts folded.
	const areaOpen = (g: Area) => unfolded(`a:${g.key}`, g.key !== 'learn' || area === 'learn') || areaNew(g);
	const mine = $derived((data.staff?.name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((w: string) => w[0].toUpperCase()).join('') || '?');
	const initials = $derived(
		data.program.name
			.split(/\s+/)
			.filter((w: string) => /^[\p{L}\p{N}]/u.test(w))
			.slice(0, 2)
			.map((w: string) => w[0].toUpperCase())
			.join('') || 'CC'
	);

	// The menu is a <details> sent folded (a phone never paints the whole menu before it folds). From 64 rem
	// CSS shows it as a sidebar whether or not it is open; on a narrow screen the Menu button opens it, with or
	// without JavaScript, and JavaScript folds it again after each page change.
	let menu: HTMLDetailsElement | undefined = $state();
	const wide = () => window.matchMedia('(min-width: 64rem)').matches;
	// Signing in brings the menu without loading the page again: it is folded or open as the screen wants from then too.
	$effect(() => { if (menu) menu.open = wide(); });
	onMount(() => void (js.on = true));
	// A fold somebody opened while this script was still loading: the script sets every fold as the server drew it when it
	// takes over, which would shut it under their finger. This line runs just before that, and the next right after.
	const early = typeof document === 'undefined' ? [] : [...document.querySelectorAll<HTMLDetailsElement>('main details[open]')];
	onMount(() => { for (const d of early) d.open = true; });
	onMount(() => {
		document.documentElement.classList.add('js');
		const mq = window.matchMedia('(min-width: 64rem)'), touch = window.matchMedia('(hover: none)').matches;
		handy = touch || !mq.matches;
		// Where nothing can point at an icon its name has to stand there, until this device's own choice says otherwise.
		if (touch && !/(?:^|; )cc_bar=/.test(document.cookie)) chosen = true;
		const sync = () => { handy = touch || !mq.matches; if (menu) menu.open = mq.matches; };
		mq.addEventListener('change', sync);
		return () => mq.removeEventListener('change', sync);
	});
	afterNavigate(() => {
		stopLooking();
		if (menu && !wide()) menu.open = false;
		// A long menu scrolls by itself: the page somebody is on is always in sight in it.
		else menu?.querySelector('.is-area [aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
	});
	// What is stuck at the top of the screen (the phone's top bar, when it stays), as --topbar-h on the page, so a
	// page's own sticky bar sits under it instead of behind it. 0 where the top bar scrolls away.
	let sideEl: HTMLElement | undefined = $state();
	onMount(() => {
		const root = document.documentElement;
		const set = () => {
			const el = sideEl;
			if (!el) return;
			const cs = getComputedStyle(el);
			const top = cs.position === 'sticky' && el.getBoundingClientRect().width >= window.innerWidth * 0.9;
			root.style.setProperty('--topbar-h', top ? `${Math.ceil(el.getBoundingClientRect().height)}px` : '0px');
		};
		set();
		const ro = sideEl ? new ResizeObserver(set) : null;
		if (sideEl) ro!.observe(sideEl);
		window.addEventListener('resize', set);
		return () => { ro?.disconnect(); window.removeEventListener('resize', set); };
	});
</script>

<svelte:window onkeydown={(e) => { search(e); backOut(e); if (e.key === 'Escape' && peek) stopLooking(); }} onfocusin={(e) => { if (peek && e.target instanceof Node && !sideEl?.contains(e.target)) stopLooking(); }} />
<!-- The accent from Settings: its address carries the look's version, so a save repaints every page at once. -->
<svelte:head>
	<link rel="stylesheet" href="/theme.css?v={data.program.look}" />
	{#if data.path === '/admin' || data.path.startsWith('/admin/')}<link rel="manifest" href="/manifest.webmanifest" /><link rel="apple-touch-icon" href="/app-icon" />{/if}
</svelte:head>

<!-- The bell (a notifications plugin's): an icon with the count as a number on it, read out as "2 new"; never a
     bare dot, and never words beside it that squeeze the phone's top bar. -->
{#snippet bell(where: string)}
	{#if data.bell}<a class="bell bell-{where}" href={data.bell.href} aria-current={data.path === data.bell.href ? 'page' : undefined} aria-label="{data.bell.label}, {data.bell.count ? `${data.bell.count} new` : 'nothing new'}" title={where === 'side' ? undefined : data.bell.count ? `${data.bell.label}: ${data.bell.count} new` : data.bell.label}><Icon name="bell" />{#if where === 'side'}<span class="rail-name">{data.bell.label}</span>{/if}{#if data.bell.count}{' '}<span class="bell-count">{data.bell.count > 99 ? '99+' : data.bell.count}</span>{/if}</a>{/if}
{/snippet}

<a class="skip" href="#main">Skip to content</a>
{#if demoBar}
	<!-- A demo server only: whose copy this is, the two sides of it, and the way to its page. It stays when the screen is locked, so nobody is stuck. -->
	<DemoBar demo={data.demo ?? null} path={data.path} search={data.search} others={t.borrowers} staffHref={staffBack ? at(staffBack.href) : undefined} locked={!!data.kiosk} />
{/if}
<div class="shell {inside ? 'in' : 'out'}" class:front={!!site} class:solo={inside && solo} class:peeking={peek !== null} class:names={inside && names}>
	<!-- Not on a demo: its bar says which side this is, and leads back. -->
	{#if pub && !site && data.staff && !data.kiosk && !demoBar}
		<p class="staff-strip"><span>This is what the {t.borrower.toLowerCase()} sees. They don’t see this line.</span> <a href={staffBack ? at(staffBack.href) : '/admin'}>{staffBack ? `Back to ${staffBack.label}` : 'Back to the staff pages'}</a></p>
	{:else if site && data.staff && !data.kiosk && !demoBar}
		<p class="staff-strip"><span>You’re signed in as {data.staff.name}. Visitors don’t see this line.</span> <a href="/admin">Back to the staff pages</a></p>
	{/if}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<header class="side" bind:this={sideEl} onpointerleave={(e) => look(e, null, 250)}>
		{#if inside && data.staff}
			<!-- The left bar (desk screens): Find, then one link per area to its first page, and at the foot the guides, Settings,
			     what is new and your account. Each is an icon, with its name beside it: while it is pointed at, or always. -->
			{#snippet areaLink(g: Area)}
				{@const w = areaWait(g)}
				<li><a href={g.links[0].href} aria-current={g.key === area ? 'true' : undefined} class={['area-' + g.key, areaNew(g) && 'is-new', g.key === peek && 'peeked']} data-area={g.key} aria-keyshortcuts={g.key === 'home' ? undefined : 'ArrowRight'} onkeydown={(e) => into(e, g.key)} onpointerenter={(e) => look(e, g.key)}>{#if g.key === 'account'}<span class="rail-me" aria-hidden="true">{mine}</span>{:else}<Icon name={iconNamed(g.icon)} />{/if}<span class="rail-name">{g.label}</span>{#if w}{' '}<span class="rail-count">{w}{' '}<span class="visually-hidden">waiting</span></span>{/if}{#if areaNew(g)}{' '}<span class="visually-hidden">(new link)</span>{/if}</a></li>
			{/snippet}
			<nav class="rail" aria-label="Areas">
				<a class="rail-find" href="/admin/find" aria-keyshortcuts="Control+K" onclick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); finding = true; }}><Icon name="search" /><span class="rail-name">Find</span><kbd aria-hidden="true">{apple ? '⌘ K' : 'Ctrl K'}</kbd></a>
				<ul class="rail-main">{#each main as g (g.key)}{@render areaLink(g)}{/each}</ul>
				<ul class="rail-foot">
					{#each foot.filter((g) => g.key !== 'account') as g (g.key)}{@render areaLink(g)}{/each}
					{#if data.bell}<li>{@render bell('side')}</li>{/if}
					{#each foot.filter((g) => g.key === 'account') as g (g.key)}{@render areaLink(g)}{/each}
					<li><form method="POST" action="/scheme" use:enhance={() => { chosen = !names; return () => {}; }}>
						<input type="hidden" name="next" value={`${data.path}${data.search}`} /><input type="hidden" name="bar" value={names ? 'icons' : 'names'} />
						<button class="rail-wide"><Icon name="sidebar" /><span class="rail-name">{names ? 'Icons only' : 'Show the names'}</span></button>
					</form></li>
				</ul>
			</nav>
		{/if}
		<!-- A public page may name its own top bar (a shop's name and home); staff pages always show the program. -->
		<a class="brand" href={siteHome ?? pubBrand?.href ?? (inside ? '/admin' : '/')} title={pubBrand?.name ?? data.program.name}>
			{#if data.program.hasLogo && (site || !pubBrand)}<img src="/logo?v={data.program.look}" alt={data.program.logoAlt} class="logo" class:on-paper={data.program.logoClear} bind:naturalWidth={logoW} bind:naturalHeight={logoH} />{#if inside && longLogo}<span class="brand-mark small-mark" aria-hidden="true">{initials}</span>{/if}{:else}<span class="brand-mark" aria-hidden="true">{pubBrand ? pubBrand.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w: string) => w[0]).join('').toUpperCase() : initials}</span>{/if}
			<span class="brand-text">
				<span class="brand-name">{pubBrand?.name ?? data.program.name}</span>
				{#if data.staff && !site}<span class="brand-place">{t.room}</span>{/if}
			</span>
		</a>
		{#if site?.menu.length}
			<!-- The front's menu: every link in sight at any width (a second line on a phone), account and cart at the end. -->
			<nav class="site-menu" aria-label="Site">
				{#snippet siteLink(l: SiteLink)}<li><a href={l.href} aria-current={siteHere === l.href.split('?')[0] ? 'page' : undefined} onclick={l.drawer ? sideways(l.label) : undefined}>{l.label}{#if l.count}{' '}<span class="site-count">{l.count}</span>{/if}</a></li>{/snippet}
				<ul class="site-pages">{#each site.menu.filter((l: SiteLink) => !l.end) as l (l.href)}{@render siteLink(l)}{/each}</ul>
				<ul class="site-end">{#each site.menu.filter((l: SiteLink) => l.end) as l (l.href)}{@render siteLink(l)}{/each}</ul>
			</nav>
		{/if}
		{#if inside && data.staff}
			{@render bell('bar')}
			<form method="POST" action="/admin/signin?/signout" class="bar-out">
				<button class="btn quiet small" aria-label="Sign out {data.staff.name}"><Icon name="signout" /><span class="label">Sign out</span></button>
			</form>
			<details class="menu" bind:this={menu} onpointerenter={stay}>
				<summary class="menu-btn"><Icon name="menu" />Menu{#if fresh.size}{' '}<span class="new-tag">New</span>{:else if waitTotal}{' '}<span class="wait-count">{waitTotal}{' '}<span class="visually-hidden">waiting</span></span>{/if}</summary>
				<div class="menu-body">
					{#snippet navLink(n: MenuLink)}
						{@const open = subOpen(n)}{@const w = waits(n)}
						<li class:has-sub={!!n.sub?.length}>
							<a href={n.href} aria-current={here(n.href) ? (place?.sub && open ? 'true' : 'page') : undefined} class:is-new={fresh.has(n.href)}><Icon name={iconNamed(n.icon)} />{n.label}{#if w}{' '}<span class="wait-count">{w}{' '}<span class="visually-hidden">waiting</span></span>{/if}{#if fresh.has(n.href)}{' '}<span class="new-tag" use:pulse>New</span>{/if}</a>
							{#if n.sub?.length}
								<details class="nav-sub" {open}>
									<summary aria-label="Under {n.label}" onclick={(e) => fold(e, n.href, open)}></summary>
									<ul aria-label={n.label}>{#each n.sub as x (x.href)}<li><a href={x.href} aria-current={open && here(n.href) && place?.sub === x.href ? 'page' : undefined}>{x.label}{#if x.href !== n.href && waitingAt.get(x.href)}{' '}<span class="wait-count">{waitingAt.get(x.href)}{' '}<span class="visually-hidden">waiting</span></span>{/if}{#if fresh.has(x.href)}{' '}<span class="new-tag" use:pulse>New</span>{/if}</a></li>{/each}</ul>
								</details>
							{/if}
						</li>
					{/snippet}
					<!-- Every area's links. A desk screen shows only the current area's (and anything just added); the Menu button on a
					     phone or tablet shows the areas, the current one open. A long area folds the parts nobody is in. -->
					<nav class="nav" aria-label="Main">
						{#if justAdded.length}
							<div class="nav-group just-added">
								<p class="nav-label" id="nav-new">Just added</p>
								<ul class="nav-list" aria-labelledby="nav-new">{#each justAdded as n (n.href)}{@render navLink(n)}{/each}</ul>
							</div>
						{/if}
						<ul class="nav-list only-narrow"><li><a href="/admin/find"><Icon name="search" />Find</a></li>{#each areas.filter((g) => g.key === 'home') as g (g.key)}{@render navLink(g.links[0])}{/each}</ul>
						{#each areas.filter((g) => g.key !== 'home') as g (g.key)}
							{@const w = areaWait(g)}
							<details class={['nav-group nav-area', `area-${g.key}`, g.key === shownArea && 'is-area']} open={areaOpen(g)}>
								<summary class="nav-area-name" onclick={(e) => fold(e, `a:${g.key}`, areaOpen(g))}><Icon name={iconNamed(g.icon)} />{g.label}{#if w}{' '}<span class="wait-count">{w}{' '}<span class="visually-hidden">waiting</span></span>{/if}</summary>
								<p class="nav-label" id="nav-{g.key}">{g.label}</p>
								{#each g.sections as x (x.key)}
									{#if g.sections.length === 1}
										<ul class="nav-list" aria-label={g.label}>{#each x.links as n (n.href)}{@render navLink(n)}{/each}</ul>
									{:else if g.links.length <= FOLD_AT}
										{#if x.label !== g.label}<p class="nav-heading">{x.label}</p>{/if}
										<ul class="nav-list" aria-label={x.label}>{#each x.links as n (n.href)}{@render navLink(n)}{/each}</ul>
									{:else}
										{@const open = unfolded(`s:${x.key}`, handy || sectionOpen(g as MenuArea, x, busy)) || x.links.some(isNew)}
										<details class="nav-rest" {open}>
											<summary class="nav-rest-label" onclick={(e) => fold(e, `s:${x.key}`, open)}>{x.label}</summary>
											<ul class="nav-list" aria-label={x.label}>{#each x.links as n (n.href)}{@render navLink(n)}{/each}</ul>
										</details>
									{/if}
								{/each}
							</details>
						{/each}
					</nav>
					<form method="POST" action="/admin/signin?/signout" class="account">
						<span class="who" title={data.staff.name}>{data.staff.name}</span>
						<button class="btn quiet small" aria-label="Sign out" title="Sign out"><Icon name="signout" /><span class="out-label">Sign out</span></button>
					</form>
				</div>
			</details>
		{/if}
	</header>
	<div class="content">
		<main id="main" tabindex="-1">
			{@render children()}
		</main>
		<footer class="site-footer">
			<!-- A locked screen has no links out (one tap would leave the kiosk on another site with no way back). -->
			<p class="runs"><span>{data.program.name}{#if data.staff && !site}{' • '}{t.room}{/if}</span><span class="dot">{' • '}</span>{#if data.kiosk}Runs on Open CineCheck, free software{:else}<span class="keep">Runs on <a href={data.source}>Open CineCheck</a></span><span class="dot">{' • '}</span><span class="keep">Free software: <a href="https://www.gnu.org/licenses/agpl-3.0.html">AGPL license</a></span>{/if}</p>
			{#if data.kiosk}<p><a class="unlock" href="/admin/kiosk">Staff: unlock this screen</a></p>{:else}
			{#if site && !data.staff}<p><a class="staff-in" href="/admin/signin">Staff sign-in</a></p>{/if}
			<!-- The staff have it on Your account; who has no account there has it here. -->
			{#if !inside}<ThemePicker scheme={data.scheme} next={`${data.path}${data.search}`} />{/if}{/if}
		</footer>
	</div>
</div>
{#if page.state.side}{#await import('$lib/components/SidePage.svelte') then { default: SidePage }}<SidePage side={page.state.side} />{/await}{/if}
{#if inside}<FindBox bind:open={finding} words="a page, a person, {lower(t.gear)}, a setting" />{/if}
