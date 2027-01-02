import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ToggleSetting } from '@/lib/tools/settingTypes';
import ToggleChips from './ToggleChips.svelte';

type Values = { a: boolean; b: boolean };
const chip = (key: keyof Values, label: string) => ({
	label,
	setting: { key, param: key, type: 'toggle', label: `${label} Emotes`, description: `${label}'s emotes.`, default: true } as ToggleSetting<Values>
});

describe('ToggleChips', () => {
	it('is a named group of checkboxes with their full names, and passes changes on', async () => {
		const onChange = vi.fn();
		render(ToggleChips, {
			label: 'Emotes',
			chips: [chip('a', '7TV'), chip('b', 'BTTV')],
			values: { a: true, b: false },
			onChange,
			idPrefix: 'mc'
		} as never);
		const group = page.getByRole('group', { name: 'Emotes' });
		const first = group.getByRole('checkbox', { name: '7TV Emotes', exact: true });
		await expect.element(first).toBeChecked();
		await expect.element(first).toHaveAccessibleDescription("7TV's emotes.");
		const second = group.getByRole('checkbox', { name: 'BTTV Emotes', exact: true });
		await expect.element(second).not.toBeChecked();
		await second.click();
		expect(onChange).toHaveBeenCalledExactlyOnceWith('b', true);
	});
});
