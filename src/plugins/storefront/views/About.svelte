<script lang="ts">
	// About the business, its founders and its team.
	import Photo from './Photo.svelte';
	import type { ShopData } from '../pages.ts';
	let { d }: { d: Extract<ShopData, { view: 'about' }> } = $props();
</script>

<h1>About {d.shop.name}</h1>
{#each d.about as para, i (i)}<p>{para}</p>{/each}
{#each [{ title: 'Founders', id: 'founders-h', list: d.founders }, { title: 'Our team', id: 'team-h', list: d.staff }] as group (group.id)}
	{#if group.list.length}
		<h2 id={group.id}>{group.title}</h2>
		<ul class="people" aria-labelledby={group.id}>
			{#each group.list as x (x.id)}
				<li class="person">
					{#if x.photo}<Photo photo={x.photo} />{/if}
					<h3>{x.name}</h3>
					{#if x.role}<p class="muted">{x.role}</p>{/if}
					{#each x.bio as para, i (i)}<p>{para}</p>{/each}
				</li>
			{/each}
		</ul>
	{/if}
{/each}
{#if !d.about.length && !d.founders.length && !d.staff.length}<p>More about us soon.</p>{/if}
