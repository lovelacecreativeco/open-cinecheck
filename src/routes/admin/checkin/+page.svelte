<script lang="ts">
	import ScanBox from '$lib/components/ScanBox.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import EarlierReturn from '$lib/components/EarlierReturn.svelte';
	let { data, form } = $props();
</script>

<svelte:head><title>Check in • {data.program.name}</title></svelte:head>

<PageHeader title="Check in" subtitle="Scan each item as it comes back. It’s checked in on whatever {data.terms.booking.toLowerCase()} has it out. A kit comes back item by item." />
<EarlierReturn view={data.earlier} part="on" to="/admin/checkin" />
<section class="card main">
	<ScanBox action="" id="code" label="Scan an item coming back" hint="Or type its code and press Enter." button="Check in" result={form?.result} />
	{#if form?.bookingId}<p class="open-link"><a href="/admin/bookings/{form.bookingId}">Open {data.terms.booking.toLowerCase()} <span class="mono">#{form.bookingId}</span></a></p>{/if}
	<EarlierReturn view={data.earlier} part="form" to="/admin/checkin" />
</section>
