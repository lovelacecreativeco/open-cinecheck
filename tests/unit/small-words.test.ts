import { describe, expect, it } from 'vitest';
import { lowerLabel } from '../../src/lib/terms';
import { perUnit } from '../../src/plugins/projects/rules';

describe('small words on screen', () => {
	it('a label inside a sentence is lower case, but names and initials keep their capitals', () => {
		expect(lowerLabel('Client ID')).toBe('client ID');
		expect(lowerLabel('API key')).toBe('API key');
		expect(lowerLabel('Slack webhook address')).toBe('Slack webhook address');
		expect(lowerLabel('Teams webhook address')).toBe('Teams webhook address');
	});
	it('what a price is for reads as English', () => {
		expect(['hour', 'day', 'each'].map(perUnit)).toEqual(['An hour', 'A day', 'Each']);
	});
});
