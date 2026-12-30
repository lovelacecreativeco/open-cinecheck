<script lang="ts">
	// A picture, or up to four for a package. With no picture there is no picture area at all (never an empty box).
	type Shot = { src: string; alt: string; w: number; h: number };
	let { photo, eager = false, many }: { photo: Shot | null; eager?: boolean; many?: Shot[] } = $props();
</script>

{#if many}<div class="photo many">{#each many as g (g.src)}<img src={g.src} alt="" width={g.w} height={g.h} loading={eager ? 'eager' : 'lazy'} decoding="async" />{/each}</div>
{:else if photo}<div class="photo"><img src={photo.src} alt={photo.alt} width={photo.w} height={photo.h} loading={eager ? 'eager' : 'lazy'} decoding="async" /></div>{/if}
