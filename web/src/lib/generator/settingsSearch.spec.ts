import { describe, expect, it } from 'vitest';
import { searchSettings, SETTING_SEARCH_TERMS, type SettingSearchItem } from './settingsSearch';

const item = (key: string, label: string, place: string): SettingSearchItem => ({
	key,
	label,
	place,
	terms: SETTING_SEARCH_TERMS[key]
});

const ITEMS: SettingSearchItem[] = [
	item('font', 'Font', 'Text'),
	item('fontColor', 'Text Colour', 'Text'),
	item('stroke', 'Stroke', 'Text'),
	item('textShadow', 'Shadow', 'Text'),
	item('align', 'Alignment', 'Layout'),
	item('gifSize', 'GIF size', 'Emotes & badges'),
	item('kickBadges', 'Kick badges', 'More'),
	item('youtubeBadges', 'YouTube badges', 'More')
];

const keys = (query: string) => searchSettings(ITEMS, query).map((result) => result.key);

describe('searchSettings', () => {
	it('finds a setting by its own name first', () => {
		expect(keys('font')[0]).toBe('font');
		expect(keys('shadow')[0]).toBe('textShadow');
	});

	it('finds a setting by an everyday word for it', () => {
		expect(keys('outline')).toEqual(['stroke']);
		expect(keys('gif')).toContain('gifSize');
	});

	it('forgives one slip in a longer word: a wrong, missing or swapped letter', () => {
		expect(keys('shadwo')[0]).toBe('textShadow');
		expect(keys('shadw')[0]).toBe('textShadow');
		expect(keys('aligment')[0]).toBe('align');
		expect(keys('strok')[0]).toBe('stroke');
	});

	it('reads British and American spellings as the same word', () => {
		expect(keys('colour')).toContain('fontColor');
		expect(keys('color')).toContain('fontColor');
		expect(keys('centre')).toEqual(['align']);
	});

	it('needs every word to match, and keeps the catalog order among equals', () => {
		expect(keys('subs only')).toEqual(['kickBadges', 'youtubeBadges']);
		expect(keys('kick subs')).toEqual(['kickBadges']);
	});

	it('finds nothing for an empty or unrelated query', () => {
		expect(keys('')).toEqual([]);
		expect(keys('   ')).toEqual([]);
		expect(keys('zzzz')).toEqual([]);
	});
});
