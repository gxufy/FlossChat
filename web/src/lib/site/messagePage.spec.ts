import { readFileSync } from 'node:fs';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import MessagePage from './MessagePage.svelte';
import { isOverlayAddress } from './overlayAddress.ts';

describe('the page with one message', () => {
	it('says it, with one way on', () => {
		const { head, body } = render(MessagePage, { props: { title: 'Page not found', tabTitle: 'Page not found | FlossChat' } });
		expect(body).toContain('Page not found</h1>');
		expect(body).toContain('href="/multichat"');
		expect(head).toContain('<title>Page not found | FlossChat</title>');
		expect(head).toContain('.message-page {');
	});

	it('has no stylesheet: the error page is loaded with every overlay', () => {
		const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
		for (const path of ['./MessagePage.svelte', './GoogleFonts.svelte', './SiteIcons.svelte', '../../routes/+error.svelte']) {
			expect(source(path)).not.toMatch(/^<style|import '[^']*\.css'/m);
		}
	});
});

describe('isOverlayAddress', () => {
	const at = (address: string) => isOverlayAddress(new URL(address, 'https://flosschat.app'));

	it('knows overlays, which stay see-through over a stream', () => {
		for (const address of ['/multichat?kick=x', '/?twitch=x', '/counter', '/counter?twitch=x', '/audience', '/overlay/chat', '/pogly-preview/counter', '/preview-frame/chat']) {
			expect(at(address), address).toBe(true);
		}
	});

	it('from the site’s own pages', () => {
		for (const address of ['/', '/multichat', '/multichat#viewer-counter', '/badges?mock=no-badges', '/support', '/counters', '/nope?a=b']) {
			expect(at(address), address).toBe(false);
		}
	});
});
