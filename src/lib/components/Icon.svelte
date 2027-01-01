<!-- @component
One icon from the app's own family: a 24 px grid, 2 px round strokes, no fills, in the color of the text. Always
decoration, hidden from screen readers: the words beside it say the same thing. `ICONS`, exported from this
file, holds the drawings.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `name` | `IconName` | required | Which icon. |
| `class` | `string` | `''` | Extra classes on the drawing. |

It takes no snippets.

```svelte
<Icon name="calendar" />
```
-->
<script lang="ts" module>
	/** One icon family: 24 px grid, 2 px round strokes, no fills, drawn in currentColor. Decorative only
	 *  (aria-hidden): every icon sits beside words that say the same thing. */
	export const ICONS = {
		home: 'M4 11l8-7 8 7v9H4zM10 20v-6h4v6',
		today: 'M4 5h16v15H4zM4 10h16M9 3v4M15 3v4',
		bookings: 'M5 4h14v16H5zM9 9h6M9 13h6M9 17h3',
		checkin: 'M14 4h5v16h-5M3 12h11M10 8l4 4-4 4',
		checkout: 'M10 4H5v16h5M21 12H10M17 8l4 4-4 4',
		who: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 4.5a3.5 3.5 0 0 1 0 6.5M21 20c0-2.6-1.7-4.9-4-5.7',
		gear: 'M3 8h3l2-3h8l2 3h3v11H3zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
		labels: 'M4 4h7l9 9-7 7-9-9zM8.5 8.5h.01',
		import: 'M12 3v12M7 10l5 5 5-5M4 17v3h16v-3',
		people: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4.4 3.6-8 8-8s8 3.6 8 8',
		settings: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4',
		plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
		plus: 'M12 5v14M5 12h14',
		check: 'M5 12.5l4.5 4.5L19 7.5',
		ok: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12.5l2.7 2.7L16 9.8',
		alert: 'M12 3l10 18H2zM12 10v4M12 17.5h.01',
		stop: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9 9l6 6M15 9l-6 6',
		info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01',
		tap: 'M6 14.5a4 4 0 0 0 0-5M10 17.5a8.5 8.5 0 0 0 0-11M14 20.5a13 13 0 0 0 0-17',
		scan: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 12h8',
		camera: 'M3 8h3l2-3h8l2 3h3v11H3zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
		print: 'M7 9V3h10v6M7 17H4v-8h16v8h-3M7 14h10v7H7z',
		search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM20 20l-4.8-4.8',
		signout: 'M12 3v8M6.6 6.6a7.5 7.5 0 1 0 10.8 0',
		menu: 'M4 7h16M4 12h16M4 17h16',
		filter: 'M4 5h16l-6 8v6l-4-2v-4z',
		columns: 'M4 5h16v14H4zM9.5 5v14M14.5 5v14',
		clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
		box: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
		// For plugin pages (rules, rooms, time, productions): the same grid and stroke.
		door: 'M6 21V3h12v18M3 21h18M14 12h.01',
		key: 'M8 15a4 4 0 1 1 3.5-6H21v3h-2v3h-3v-3h-4.5A4 4 0 0 1 8 15z',
		food: 'M7 3v8a2 2 0 0 0 4 0V3M9 11v10M16 3c-2 2-2 6 0 8v10',
		quiet: 'M4 10v4h4l5 4V6L8 10zM17 9l4 6M21 9l-4 6',
		sound: 'M4 10v4h4l5 4V6L8 10zM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11',
		phone: 'M8 3h8v18H8zM11 18h2',
		safety: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',
		trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
		calendar: 'M4 5h16v15H4zM4 10h16M9 3v4M15 3v4M8 14h3v3H8z',
		van: 'M2 6h12v11H9.5M4.5 17H2V6M14 9h4l4 4v4h-2.5M14.5 17H14V9M7 15a2 2 0 1 0 0 4a2 2 0 0 0 0-4M17 15a2 2 0 1 0 0 4a2 2 0 0 0 0-4',
		film: 'M4 4h16v16H4zM8 4v16M16 4v16M4 8h4M4 12h4M4 16h4M16 8h4M16 12h4M16 16h4',
		star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
		chart: 'M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6',
		swap: 'M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4',
		bolt: 'M13 3L5 14h6l-1 7 8-11h-6z',
		hands: 'M4 12l4-4 4 4 4-4 4 4M8 16h8',
		light: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9V16h7v-2.1A6 6 0 0 0 12 3z',
		mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4',
		chat: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5',
		receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3',
		palette: 'M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.9-.7-1.3-.7-2.1 0-.9.7-1.6 1.6-1.6H17a4 4 0 0 0 4-4c0-4.9-4-8.7-9-8.7zM7.5 12h.01M9.5 7.5h.01M14.5 7.5h.01M17 11.5h.01',
		mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
		doc: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7',
		book: 'M12 6.5C10 5 7 4.5 3 4.5v14c4 0 7 .5 9 2 2-1.5 5-2 9-2v-14c-4 0-7 .5-9 2zM12 6.5v14',
		archive: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
		bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20.5a2 2 0 0 0 4 0',
		// For the steps of a workflow: a branch, a loop, back, a tag, a sum, a hand, a flow, something done, a menu of more.
		branch: 'M12 3v6M12 9c0 4-6 3-6 8v4M12 9c0 4 6 3 6 8v4',
		loop: 'M5 12a7 7 0 0 1 12-4.9L20 10M20 5v5h-5M19 12a7 7 0 0 1-12 4.9L4 14M4 19v-5h5',
		shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
		back: 'M9 7l-5 5 5 5M4 12h11a5 5 0 0 1 0 10h-3',
		tag: 'M4 4h7l9 9-7 7-9-9zM8.5 8.5h.01',
		sum: 'M17 5H6l7 7-7 7h11',
		hand: 'M8 12V5.5a1.5 1.5 0 0 1 3 0V11M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6a1.5 1.5 0 0 1 3 0v9c0 3.5-2.5 6-5.5 6S7 19.500 5.500 17L3.700 13.800a1.500 1.500 0 0 1 2.600-1.500L8 14.500',
		flow: 'M4 4h6v5H4zM14 15h6v5h-6zM7 9v4a4 4 0 0 0 4 4h3',
		action: 'M7 5l11 7-11 7z',
		sidebar: 'M4 5h16v14H4zM9.5 5v14',
		left: 'M19 12H5M11 6l-6 6 6 6',
		up: 'M12 19V5M6 11l6-6 6 6',
		down: 'M12 5v14M6 13l6 6 6-6',
		right: 'M5 12h14M13 6l6 6-6 6',
		undo: 'M8 5L4 9l4 4M4 9h10a6 6 0 0 1 0 12H9',
		redo: 'M16 5l4 4-4 4M20 9H10a6 6 0 0 0 0 12h5',
		minus: 'M5 12h14',
		fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
		close: 'M6 6l12 12M18 6L6 18',
		copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
		// A list of names (Class rosters): three lines, each with a dot.
		list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01'
	} as const;
	/** The name of a drawing, so a page that asks for one that isn’t there doesn’t compile. */
	export type IconName = keyof typeof ICONS;
	/** The drawing somebody named, or another when there is none by that name (a plugin may name one from a later version). */
	export const iconNamed = (name: string | undefined, otherwise: IconName = 'plug'): IconName => (name && Object.hasOwn(ICONS, name) ? (name as IconName) : otherwise);
</script>

<script lang="ts">
	let { name, class: cls = '' }: { name: IconName; class?: string } = $props();
</script>

<svg class="icon {cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={ICONS[name]} /></svg>
