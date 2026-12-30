<script lang="ts">
	// What a phone shows when it is held to a tag by someone who isn't signed in: whose this is, and how to reach them.
	let { data } = $props();
	const t = $derived(data.tag);
</script>

<svelte:head>
	<title>{t.unknown ? 'No gear has this tag' : `This belongs to ${t.name}`}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="tag-page">
	{#if t.unknown}
		<h1>No gear here has {#if t.code}the code <span class="mono">{t.code}</span>{:else}that code{/if}</h1>
		<p>It may have been taken off, or belong to another program. To put this tag on something, open that item or kit and add the tag there.</p>
		<p class="acts"><a class="btn" href="/admin/items">Find the item</a> <a class="btn quiet" href="/admin/kits">Find the kit</a></p>
	{:else}
		<h1>This belongs to {t.name}</h1>
		{#if t.phones.length || t.mail || t.places.length}
			<p>If you have found it, thank you. Here is how to get it back to us.</p>
			<ul class="reach">
				{#each t.phones as p (p.text)}<li>{#if p.href}<a class="btn" href={p.href}>Call {p.text}</a>{:else}{p.text}{/if}</li>{/each}
				{#if t.mail}<li>{#if t.mail.href}<a class="btn quiet" href={t.mail.href}>Email {t.mail.text}</a>{:else}{t.mail.text}{/if}</li>{/if}
			</ul>
			{#each t.places as p, i (i)}<address>{#if p.name}<strong>{p.name}</strong><br />{/if}{#each p.lines as l, n (n)}{l}{#if n < p.lines.length - 1}<br />{/if}{/each}</address>{/each}
		{:else}
			<p>If you have found it, thank you. Please hand it back to {t.name}.</p>
		{/if}
		{#if t.code}<p class="quoted">Its code is <span class="mono">{t.code}</span>.</p>{/if}
		<p><a href={t.next}>Staff: sign in to open its page</a></p>
	{/if}
</div>

<style>
	.tag-page { max-width: 36rem; margin: 0 auto; padding: var(--space-6) var(--space-4); }
	h1 { overflow-wrap: anywhere; }
	.mono { overflow-wrap: anywhere; }
	.reach { list-style: none; margin: var(--space-4) 0; padding: 0; display: grid; gap: var(--space-3); justify-items: start; }
	.reach .btn { white-space: normal; overflow-wrap: anywhere; }
	address { font-style: normal; margin: var(--space-4) 0; }
	.quoted { color: var(--muted); }
	.tag-page a:not(.btn) { display: inline-flex; align-items: center; min-height: 44px; }
	.acts { display: flex; flex-wrap: wrap; gap: var(--space-2); }
</style>
