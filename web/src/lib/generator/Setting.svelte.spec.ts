import { page, userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { TextSetting } from '@/lib/tools/settingTypes';
import Setting from './Setting.svelte';

type Values = { scale: string };
const scale: TextSetting<Values> = { key: 'scale', param: 'scale', type: 'text', label: 'Emote scale', default: '' };

describe('Setting as a slider', () => {
	it('shows the value once, fills the track to it, and offers Reset only when changed', async () => {
		const onChange = vi.fn();
		const props = { setting: scale, value: '', onChange, idPrefix: 'mc', range: { min: 0.5, max: 3, step: 0.1, unit: '×', blankLabel: 'Default' } };
		const screen = await render(Setting, props as never);
		const slider = page.getByRole('slider', { name: 'Emote scale' });
		const fill = () => Number((slider.element() as HTMLElement).style.getPropertyValue('--fill'));
		await expect.element(slider).toHaveAttribute('aria-valuetext', 'Default');
		await expect.element(slider).toHaveValue('1');
		expect(fill()).toBeCloseTo(0.2);
		expect(document.querySelector('.range-value')!.textContent).toBe('Default');
		await expect.element(page.getByRole('button', { name: 'Reset Emote scale' })).not.toBeInTheDocument();

		await slider.click({ position: { x: 1, y: 5 } });
		expect(onChange).toHaveBeenLastCalledWith('scale', '0.5');

		await screen.rerender({ ...props, value: '3' } as never);
		expect(document.querySelector('.range-value')!.textContent).toBe('3×');
		expect(fill()).toBe(1);
		await page.getByRole('button', { name: 'Reset Emote scale' }).click();
		expect(onChange).toHaveBeenLastCalledWith('scale', '');
		await expect.element(slider).toHaveFocus();
		await userEvent.keyboard('{ArrowLeft}');
		expect(onChange).toHaveBeenLastCalledWith('scale', '2.9');
	});
});
