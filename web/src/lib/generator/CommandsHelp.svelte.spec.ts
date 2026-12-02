import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import CommandsHelp from './CommandsHelp.svelte';

afterEach(() => {
	vi.restoreAllMocks();
});

describe('Commands & help', () => {
	it('groups the commands by what they are for', async () => {
		await render(CommandsHelp);
		const titles = [...document.querySelectorAll('.cmds-section-title')].map((title) => title.textContent);
		expect(titles).toEqual(['Chat', 'Platforms', 'On screen', 'Alerts & look', 'Helpers', 'For your viewers']);
		await expect.element(page.getByText('Wipe the chat')).toBeInTheDocument();
		await expect.element(page.getByText('Broadcaster only').first()).toBeInTheDocument();
		await expect.element(page.getByText('Anyone')).toBeInTheDocument();
		expect(document.querySelectorAll('[data-section=platforms] .platform-mark')).toHaveLength(5);
	});

	it('a command copies whole, ready to paste into chat', async () => {
		const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
		await render(CommandsHelp);
		await page.getByRole('button', { name: 'Copy !flosschat clear' }).click();
		expect(write).toHaveBeenLastCalledWith('!flosschat clear');
		await expect.element(page.getByRole('status')).toHaveTextContent('!flosschat clear copied to the clipboard.');
		await page.getByRole('button', { name: 'Copy !flosschat img followed by the link or emote' }).click();
		expect(write).toHaveBeenLastCalledWith('!flosschat img ');
		await page.getByRole('button', { name: 'Copy !flosschat events off' }).click();
		expect(write).toHaveBeenLastCalledWith('!flosschat events off');
	});

	it('search narrows the rows, and says when nothing matches', async () => {
		await render(CommandsHelp);
		await userEvent.type(page.getByRole('searchbox', { name: 'Search commands' }), 'freeze');
		await expect.poll(() => [...document.querySelectorAll('.cmds-row')].map((row) => row.getAttribute('data-row'))).toEqual(['pause']);
		await userEvent.clear(page.getByRole('searchbox', { name: 'Search commands' }));
		await userEvent.type(page.getByRole('searchbox', { name: 'Search commands' }), 'zzz');
		await expect.element(page.getByText('Nothing matches “zzz”.')).toBeInTheDocument();
	});
});
