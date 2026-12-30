<!-- @component
"Use camera" beside a box that takes labels. It uses the browser's own barcode reader where there is one
(`BarcodeDetector`: Chrome and Edge on Android or a Mac). Elsewhere (Safari on an iPhone, Firefox, Windows) it loads our
own reader (`qr-read.ts`), which reads QR codes, the kind our labels carry, and not the barcodes with stripes. The
button appears wherever the browser can use a camera, which takes an https address.

It reads until it is closed, so a pile can be scanned one label after another. A label still in the picture
counts once, and again only after two seconds out of sight.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `id` | `string` | required | Starts the ids of its parts. |
| `onscan` | `(raw: string) => void` | required | Called with each label read. |
| `onclose` | `() => void` | none | Called when the camera closes, for example to put the keyboard back in the box. |
| `once` | `boolean` | `false` | Close after the first label. |
| `able` (can be bound) | `boolean` | `false` | Bind it to know whether this browser can read labels. |
| `open` (can be bound) | `boolean` | `false` | Bind it to know or decide whether the camera is on. |
| `say` (can be bound) | `string` | `''` | What is said under the picture: the answer to the last label. |

It takes no snippets.

```svelte
<CameraScan id="code" onscan={(raw) => take(raw)} bind:open bind:say />
```
-->
<script lang="ts">
	import Icon from './Icon.svelte';
	let { id, onscan, onclose, once = false, able = $bindable(false), open = $bindable(false), say = $bindable('') }: {
		id: string;
		onscan: (raw: string) => void;
		onclose?: () => void;
		once?: boolean;
		/** This browser can read labels with its camera. */
		able?: boolean;
		open?: boolean;
		/** What is said under the picture: the answer to the last label. */
		say?: string;
	} = $props();
	let dialog: HTMLDialogElement | undefined = $state();
	let video: HTMLVideoElement | undefined = $state();
	let stream: MediaStream | null = null;
	let timer: ReturnType<typeof setTimeout> | null = null;

	$effect(() => {
		// A computer at the counter with no camera isn't offered one. Before anybody allows it, a browser still says there is one.
		if (typeof navigator.mediaDevices?.getUserMedia === 'function')
			void (async () => {
				try {
					able = (await navigator.mediaDevices.enumerateDevices()).some((d) => d.kind === 'videoinput');
				} catch {
					able = true;
				}
			})();
		return stop;
	});
	/** The browser's own barcode reader, which TypeScript's list of browser things doesn't have yet. */
	interface OwnReader { new (o: { formats: string[] }): { detect(from: HTMLVideoElement): Promise<Array<{ rawValue: string }>> }; getSupportedFormats(): Promise<string[]> }
	type Reader = (video: HTMLVideoElement) => Promise<string | undefined>;
	const KINDS = ['qr_code', 'code_128', 'code_39', 'codabar', 'ean_13'];
	/** The browser's own reader when it has one that knows QR codes, else ours. */
	async function reader(): Promise<{ read: Reader; stripes: boolean }> {
		const Own = (window as Window & { BarcodeDetector?: OwnReader }).BarcodeDetector;
		try {
			const can: string[] = Own ? await Own.getSupportedFormats() : [];
			if (Own && can.includes('qr_code')) {
				const formats = KINDS.filter((k) => can.includes(k)), own = new Own({ formats });
				return { read: async (v) => (await own.detect(v))?.[0]?.rawValue, stripes: formats.length > 1 };
			}
		} catch {
			/* it says it is there and isn't: ours */
		}
		const { grayOf, readQr } = await import('$lib/qr-read');
		const canvas = document.createElement('canvas'), pen = canvas.getContext('2d', { willReadFrequently: true });
		let turn = 0;
		return {
			stripes: false,
			read: async (v) => {
				if (!pen || !v.videoWidth) return undefined;
				// The whole picture made small, and every other time its middle at full size, for a label held far away.
				const near = turn++ % 2 === 1, side = Math.min(v.videoWidth, v.videoHeight), from = near ? Math.min(side, 640) : 0;
				const w = near ? from : v.videoWidth, h = near ? from : v.videoHeight, k = Math.min(1, 640 / Math.max(w, h));
				canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
				pen.drawImage(v, (v.videoWidth - w) / 2, (v.videoHeight - h) / 2, w, h, 0, 0, canvas.width, canvas.height);
				return readQr(grayOf(pen.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)) ?? undefined;
			}
		};
	}
	function stop() {
		if (timer) clearTimeout(timer);
		timer = null;
		stream?.getTracks().forEach((t) => t.stop());
		stream = null;
		open = false;
	}
	export async function start() {
		say = 'Starting the camera…';
		dialog?.showModal();
		open = true;
		try {
			const got = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
			// Closed while the browser was still asking whether it may: the camera goes off again.
			if (!open || !video) return got.getTracks().forEach((t) => t.stop());
			stream = got;
			video.srcObject = stream;
			await video.play();
			const { read, stripes } = await reader();
			say = stripes ? 'Hold the label inside the picture.' : 'Hold the square code inside the picture.';
			let last = '';
			let seen = 0;
			const look = async () => {
				if (!stream || !video) return;
				try {
					const raw = await read(video);
					if (raw && raw === last && Date.now() - seen < 2000) seen = Date.now();
					else if (raw && open) {
						last = raw;
						seen = Date.now();
						say = 'Checking…';
						if (once) close();
						onscan(raw);
						if (once) return;
					}
				} catch {
					/* a frame that can't be read: try the next */
				}
				timer = setTimeout(look, 200);
			};
			void look();
		} catch {
			const was = open;
			stop();
			open = was;
			say = 'The camera didn’t start. Allow the camera for this site, or type the code.';
		}
	}
	/** Escape closes it too, so whatever follows hangs on the dialog's own close. */
	export function close() {
		stop();
		if (dialog?.open) dialog.close();
	}
	function closed() {
		stop();
		onclose?.();
	}
</script>

{#if able}
	<button type="button" class="btn quiet" onclick={start}><Icon name="camera" />Use camera</button>
	<dialog bind:this={dialog} class="camera" aria-labelledby="{id}-cam-h" onclose={closed}>
		<h2 id="{id}-cam-h">Scan with the camera</h2>
		<video bind:this={video} playsinline muted></video>
		<p role="status">{say}</p>
		<button type="button" class="btn" onclick={close}>{once ? 'Close' : 'Done scanning'}</button>
	</dialog>
{/if}
