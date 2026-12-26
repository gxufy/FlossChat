import { describe, expect, it } from 'vitest';
import {
	connectErrorText,
	connectResultKey,
	noteConnectStarted,
	readConnectHash,
	rememberAccounts,
	rememberedAccounts,
	storeConnectResult,
	takeConnectResult,
	takeConnectStarted
} from './accountConnect.ts';

function memoryStorage(): Storage {
	const items = new Map<string, string>();
	return {
		get length() {
			return items.size;
		},
		clear: () => items.clear(),
		getItem: (key) => items.get(key) ?? null,
		key: (index) => [...items.keys()][index] ?? null,
		removeItem: (key) => void items.delete(key),
		setItem: (key, value) => void items.set(key, String(value))
	};
}

const PAGE = { page: 'gxufy.streams', name: 'Gxufy Streams' };

describe('Connect hand-over', () => {
	it('reads what the callback put after the #', () => {
		expect(readConnectHash('facebook', `#pages=${encodeURIComponent(JSON.stringify([PAGE, { page: 'not a name', name: 'x' }]))}`)).toEqual({
			pages: [PAGE]
		});
		expect(readConnectHash('facebook', '#error=cancelled')).toEqual({ error: 'cancelled' });
		expect(readConnectHash('facebook', '#error=no-pages')).toEqual({ error: 'no-pages' });
		expect(readConnectHash('facebook', '#error=whatever')).toEqual({ error: 'failed' });
		expect(readConnectHash('facebook', '#pages=%7Bnot-json')).toEqual({ error: 'failed' });
		expect(readConnectHash('facebook', '')).toEqual({ error: 'failed' });
	});

	it('remembers the Pages connected from this browser, the newest first', () => {
		const storage = memoryStorage();
		const second = { page: '1002', name: 'Second Page' };
		expect(rememberedAccounts('facebook', storage)).toEqual([]);
		rememberAccounts('facebook', storage, [PAGE]);
		rememberAccounts('facebook', storage, [second]);
		expect(rememberAccounts('facebook', storage, [{ ...PAGE, name: 'Renamed' }])).toEqual([{ ...PAGE, name: 'Renamed' }, second]);
		expect(rememberedAccounts('facebook', storage)).toHaveLength(2);
		expect(rememberAccounts('facebook', null, [PAGE])).toEqual([PAGE]);
	});

	it('believes only a sign-in this browser started, once and within the hour', () => {
		const storage = memoryStorage();
		const now = Date.parse('2026-12-21T20:00:00Z');
		expect(takeConnectStarted('x', storage, now)).toBe(false);
		noteConnectStarted('x', storage, now);
		expect(takeConnectStarted('facebook', storage, now)).toBe(false);
		expect(takeConnectStarted('x', storage, now + 5 * 60_000)).toBe(true);
		expect(takeConnectStarted('x', storage, now + 5 * 60_000)).toBe(false);
		noteConnectStarted('x', storage, now);
		expect(takeConnectStarted('x', storage, now + 61 * 60_000)).toBe(false);
		expect(takeConnectStarted('x', null, now)).toBe(false);
	});

	it('is taken once, and only while fresh', () => {
		const storage = memoryStorage();
		const now = Date.parse('2026-12-21T20:00:00Z');
		storeConnectResult('facebook', storage, { pages: [PAGE] }, now);
		expect(takeConnectResult('facebook', storage, now + 1000)).toEqual({ pages: [PAGE] });
		expect(takeConnectResult('facebook', storage, now + 1000)).toBeNull();

		storeConnectResult('facebook', storage, { pages: [PAGE] }, now);
		expect(takeConnectResult('facebook', storage, now + 11 * 60_000)).toBeNull();
		expect(storage.getItem(connectResultKey('facebook'))).toBeNull();

		storage.setItem(connectResultKey('facebook'), '{oops');
		expect(takeConnectResult('facebook', storage, now)).toBeNull();
		expect(takeConnectResult('facebook', null, now)).toBeNull();
	});

	it('keeps the two platforms apart', () => {
		const storage = memoryStorage();
		const now = Date.parse('2026-12-22T20:00:00Z');
		const account = { page: 'gxufy', name: 'gxufy' };
		storeConnectResult('instagram', storage, { pages: [account] }, now);
		expect(takeConnectResult('facebook', storage, now)).toBeNull();
		expect(takeConnectResult('instagram', storage, now)).toEqual({ pages: [account] });
		rememberAccounts('instagram', storage, [account]);
		expect(rememberedAccounts('facebook', storage)).toEqual([]);
		expect(readConnectHash('instagram', '#error=no-comments')).toEqual({ error: 'no-comments' });
		expect(connectErrorText('instagram', 'no-comments')).toMatch(/comments/);
		expect(connectErrorText('instagram', 'cancelled')).toBe('Instagram wasn’t connected.');
		expect(connectErrorText('facebook', 'no-pages')).toMatch(/No Page came back/);
	});
});
