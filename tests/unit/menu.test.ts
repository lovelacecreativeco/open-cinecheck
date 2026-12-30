// The box over a long menu (src/lib/menu.ts): it finds every choice that holds the words typed and nothing else, and
// never drops the choice already made.
import { describe, expect, it } from 'vitest';
import { countOf, findIn, holds, shownIn, type MenuGroup } from '../../src/lib/menu';

const people: MenuGroup[] = [{ options: [{ value: 1, label: 'Ada Park (Video 1)' }, { value: 2, label: 'Zoë Núñez (Video 2)' }, { value: 3, label: 'Park Lane' }] }];
const gear: MenuGroup[] = [{ label: 'Models', options: [{ value: 'm_1', label: 'LED panel' }, { value: 'm_2', label: 'Tripod' }] }, { label: 'Kits', options: [{ value: 'k_1', label: 'Panel kit' }] }];
const names = (g: MenuGroup[]) => g.flatMap((x) => x.options.map((o) => o.label));
const WORDS = ['park', 'ada', 'zoe', 'led', 'kit', 'a', '1'];
/** The same made-up menus every run: a small seeded generator. */
function* menus(n: number) {
	let s = 7;
	const below = (k: number) => (s = (s * 48271) % 2147483647) % k;
	const some = (least: number, most: number) => Array.from({ length: least + below(most - least + 1) }, () => WORDS[below(WORDS.length)]);
	for (let i = 0; i < n; i++) {
		let id = 0;
		const m: MenuGroup[] = Array.from({ length: below(5) }, () => ({ label: [undefined, 'Kits', 'Models', 'Audio'][below(4)], options: Array.from({ length: below(12) }, () => ({ value: id++, label: some(1, 4).join(' ') })) }));
		yield { m, words: some(0, 3), pick: below(Math.max(4, id + 3)) };
	}
}

describe('finding in a long menu', () => {
	it('takes the words in any order and case, and letters without their accents', () => {
		expect(names(findIn(people, 'PARK ada'))).toEqual(['Ada Park (Video 1)']);
		expect(names(findIn(people, 'zoe nunez'))).toEqual(['Zoë Núñez (Video 2)']);
		expect(names(findIn(people, 'video'))).toHaveLength(2);
		expect(findIn(people, 'nobody')).toEqual([]);
	});
	it('a number typed with its # is that number, not one that begins with it', () => {
		const g = [{ options: [{ value: 12, label: '#12, Ada' }, { value: 120, label: '#120, Ada' }] }];
		expect(findIn(g, '#12').flatMap((x) => x.options.map((o) => o.value))).toEqual([12]);
		expect(findIn(g, '#120 ada').flatMap((x) => x.options.map((o) => o.value))).toEqual([120]);
	});
	it('finds by a group’s name too, and leaves empty groups out', () => {
		expect(findIn(gear, 'panel').map((g) => g.label)).toEqual(['Models', 'Kits']);
		expect(names(findIn(gear, 'kits'))).toEqual(['Panel kit']);
	});
	it('lists nobody before the letters asked for', () => {
		expect(findIn(people, 'p', 2)).toEqual([]);
		expect(names(findIn(people, 'pa', 2))).toHaveLength(2);
		expect(names(shownIn(people, '', '2', 2))).toEqual(['Zoë Núñez (Video 2)']);
	});
	it('for any menu: every match and only matches, in order; the chosen one always there, once', () => {
		for (const { m, words, pick } of menus(3000)) {
			const typed = words.join(' '), found = findIn(m, typed);
			const want = m.flatMap((g) => g.options.filter((o) => words.every((w) => `${o.label} ${g.label ?? ''}`.toLowerCase().includes(w))));
			expect(found.flatMap((g) => g.options)).toEqual(want);
			const shown = shownIn(m, typed, String(pick));
			expect(holds(shown, String(pick))).toBe(holds(m, String(pick)));
			expect(countOf(shown)).toBe(want.length + (holds(m, String(pick)) && !holds(found, String(pick)) ? 1 : 0));
		}
	});
});
