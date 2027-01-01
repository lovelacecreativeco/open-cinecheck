// What a server keeps in memory (wrong tries, limits, what was looked up a moment ago) belongs to one program. On a demo
// server (DEMO=on, opencinecheck.com/docs/hosting/demo) every visitor has a program of their own, so each needs its own of these too. Whatever is
// kept in memory about somebody's data is made with `perPlace`; on any other server it is one thing, as if this weren't here.
let now: () => object | null = () => null;

/** Says how to find whose turn it is. Only the server sets it (src/lib/server/place.ts). */
export const placeFrom = (f: () => object | null) => { now = f; };

/**
 * Something kept in memory, one for each program this server runs.
 * @param make Makes an empty one: a Map, a list, or an object holding a few values.
 * @returns It reads and changes like the thing itself. It goes when its program goes.
 */
export function perPlace<T extends object>(make: () => T): T {
	const own = make(), kept = new WeakMap<object, T>();
	const here = (): T => {
		const place = now();
		if (!place) return own;
		let it = kept.get(place);
		if (!it) kept.set(place, (it = make()));
		return it;
	};
	return new Proxy({} as T, {
		get(_, key) {
			const it = here(), v = Reflect.get(it, key, it);
			return typeof v === 'function' ? v.bind(it) : v;
		},
		set: (_, key, v) => Reflect.set(here(), key, v)
	});
}
