/*
 * Connect Facebook, Connect Instagram and Connect X hand their result from the sign-in
 * window to the generator through localStorage: the window that comes back
 * (/<platform>/connected) writes it, and the generator
 * reads it on load and on the storage event. It holds only the connected
 * accounts' names, never a token.
 */
import { facebookPageKey, facebookPageName } from '@/lib/facebookPageName';
import { instagramName } from '@/lib/instagramName';
import { xAccountName, xBroadcastId } from '@/lib/xBroadcast';

export type ConnectPlatform = 'facebook' | 'instagram' | 'x';
/** The ones the generator offers. Meta lets only a reviewed app, with a
    registered business, read anyone else's Facebook or Instagram comments. */
export const OFFERED_ACCOUNTS: readonly ConnectPlatform[] = ['x'];
/** What a sign-in was for: a platform's chat, or Instagram's viewer count. */
export type ConnectFor = ConnectPlatform | 'instagram-viewers';
/** `page` names it in the overlay link; `name` is its title. */
export type ConnectedAccount = { page: string; name: string };
export type ConnectError = 'cancelled' | 'failed' | 'no-pages' | 'no-comments' | 'no-instagram';
export type ConnectResult = { pages: ConnectedAccount[] } | { error: ConnectError };

type PlatformConnect = {
	name: string;
	/** What its field is for. */
	field: string;
	/** Answers whether connecting is set up, or (?name=) an account's title. */
	lookupPath: string;
	/** The name in what was typed, or ''. */
	read: (value: unknown) => string;
	/** Equal for two ways of typing one name. */
	key: (name: string) => string;
	/** Typed something that is no name. `connect` offers to connect all the same. */
	invalid: { text: string; connect?: boolean };
	/** What it says before anything is typed. */
	hint: { lead: string; text: string };
	unconnected: string;
	errors: Partial<Record<ConnectError, string>>;
	/** One live stream's link, which its field also takes. It needs no connecting, so it works without the server's setup. */
	stream?: {
		/** The stream in what was typed, or ''. */
		read: (value: unknown) => string;
		/** The field's name and placeholder, and what to say about a username, while names can't be connected. */
		field: string;
		placeholder: string;
		only: string;
	};
};

/** For a field that has one stream's link: the overlay link carries it, so both change with every stream. */
export const NEW_LINK_EVERY_STREAM = {
	lead: 'New link every stream.',
	text: 'Paste it here, then use the new overlay link in OBS.'
};
/** The same where a name works too, as on the main platforms. */
export const oneStreamOnly = (name: string) => ({
	lead: 'This link is for one stream only.',
	text: `Type your ${name} instead, and one overlay link works for every stream.`
});

/** For a field whose channel is connected once: the overlay link then lasts, as on the main platforms. */
export const oneLinkForAll = (text: string) => ({ lead: 'One overlay link for every stream.', text });

export const ACCOUNT_CONNECT: Readonly<Record<ConnectPlatform, PlatformConnect>> = {
	facebook: {
		name: 'Facebook',
		field: 'Facebook Page',
		lookupPath: '/api/facebook/page',
		read: facebookPageName,
		key: facebookPageKey,
		invalid: { text: 'Type the name from the Page’s link: facebook.com/yourpage. Is it yours?', connect: true },
		hint: oneLinkForAll('Press Connect once and pick your Page. This box then fills in by itself.'),
		unconnected: 'This Page isn’t connected yet. Its owner does that once.',
		errors: { 'no-pages': 'No Page came back. Pick yours by name in Facebook’s list.' }
	},
	instagram: {
		name: 'Instagram',
		field: 'Instagram username',
		lookupPath: '/api/instagram/account',
		read: instagramName,
		key: (name) => name.toLowerCase().replace(/^@/, ''),
		invalid: { text: 'Type the username from the profile’s link: instagram.com/yourname' },
		hint: oneLinkForAll('Press Connect once and sign in with your Business or Creator account. This box then fills in by itself.'),
		unconnected: 'This account isn’t connected yet. Its owner does that once, with a Business or Creator account.',
		errors: { 'no-comments': 'Instagram didn’t allow comments. Connect again and leave them on.' }
	},
	x: {
		name: 'X',
		field: 'X username',
		lookupPath: '/api/x/account',
		read: xAccountName,
		key: (name) => name.toLowerCase().replace(/^@/, ''),
		invalid: { text: 'Type the username from the profile’s link: x.com/yourname' },
		hint: oneLinkForAll('Press Connect and sign in, once.'),
		unconnected: 'This account isn’t connected yet. Its owner does that once.',
		errors: {},
		stream: {
			read: xBroadcastId,
			field: 'X live link',
			placeholder: 'Paste live link',
			only: 'Names can’t be used here yet. Paste your live stream’s link: x.com/i/broadcasts/…'
		}
	}
};

/** Instagram's viewer count, which Meta gives only through the Facebook Page an account is linked to. */
export const INSTAGRAM_VIEWERS = {
	button: 'Count viewers',
	offer: 'For its viewer count, sign in to the Facebook Page it’s linked to.',
	connected: 'Its viewers are counted too.',
	/** The Page that came back leads to another account. */
	other: (names: string) => `That Page is linked to ${names}. Pick the one this account is linked to.`,
	errors: {
		cancelled: 'Its viewers aren’t counted yet.',
		failed: 'Facebook couldn’t be asked for its viewers. Try again.',
		'no-pages': 'No Page came back. Pick the one your Instagram is linked to.',
		'no-instagram': 'No Instagram came back with that Page. Link the two in Instagram’s settings, then try again.'
	} as Partial<Record<ConnectError, string>>
};

const platformOf = (what: ConnectFor): ConnectPlatform => (what === 'instagram-viewers' ? 'instagram' : what);
export const connectPath = (what: ConnectFor, popup: boolean) =>
	what === 'instagram-viewers'
		? `/api/facebook/connect?${popup ? 'popup=1&' : ''}for=instagram`
		: `/api/${what}/connect${popup ? '?popup=1' : ''}`;
export const connectResultKey = (what: ConnectFor) => `flosschat:${what}-connect:v1`;
const accountsKey = (platform: ConnectPlatform) => `flosschat:${platform}-pages:v1`;
const startedKey = (what: ConnectFor) => `flosschat:${what}-connecting:v1`;
const FRESH_MS = 10 * 60_000;
/** How long a sign-in may take. */
const SIGN_IN_MS = 60 * 60_000;
const ERRORS: readonly ConnectError[] = ['cancelled', 'failed', 'no-pages', 'no-comments', 'no-instagram'];

export function connectErrorText(what: ConnectFor, error: ConnectError): string {
	if (what === 'instagram-viewers') return INSTAGRAM_VIEWERS.errors[error] ?? INSTAGRAM_VIEWERS.errors.failed!;
	const { name, errors } = ACCOUNT_CONNECT[what];
	return errors[error] ?? (error === 'cancelled' ? `${name} wasn’t connected.` : `${name} couldn’t be connected. Try again.`);
}

const readError = (value: string): ConnectError => ERRORS.find((error) => error === value) ?? 'failed';

function readAccounts(what: ConnectFor, list: unknown): ConnectedAccount[] {
	if (!Array.isArray(list)) return [];
	return list
		.flatMap((item) => {
			const { page: raw, name } = (item ?? {}) as Record<string, unknown>;
			const page = ACCOUNT_CONNECT[platformOf(what)].read(raw);
			return page && typeof name === 'string' && name ? [{ page, name: name.slice(0, 100) }] : [];
		})
		.slice(0, 100);
}

/** The callback's `#pages=…` or `#error=…`. */
export function readConnectHash(what: ConnectFor, hash: string): ConnectResult {
	const params = new URLSearchParams(hash.replace(/^#/, ''));
	const error = params.get('error');
	if (error) return { error: readError(error) };
	let pages: ConnectedAccount[] = [];
	try {
		pages = readAccounts(what, JSON.parse(params.get('pages') ?? '[]'));
	} catch {
		/* handled below */
	}
	return pages.length ? { pages } : { error: 'failed' };
}

/** The generator is opening a sign-in: only then does it take over what comes back. */
export function noteConnectStarted(what: ConnectFor, storage: Storage | null, now = Date.now()): void {
	try {
		storage?.setItem(startedKey(what), String(now));
	} catch {
		/* storage off: no result can be handed over either */
	}
}

/** Whether this browser started that sign-in; asked once per sign-in. */
export function takeConnectStarted(what: ConnectFor, storage: Storage | null, now = Date.now()): boolean {
	try {
		const at = Number(storage?.getItem(startedKey(what)) ?? NaN);
		storage?.removeItem(startedKey(what));
		return at <= now && now - at < SIGN_IN_MS;
	} catch {
		return false;
	}
}

export function storeConnectResult(what: ConnectFor, storage: Storage | null, result: ConnectResult, now = Date.now()): void {
	try {
		storage?.setItem(connectResultKey(what), JSON.stringify({ ...result, at: now }));
	} catch {
		/* storage off: the window says what happened instead */
	}
}

/** A result from the last ten minutes, taken out of storage so it is used once. */
export function takeConnectResult(what: ConnectFor, storage: Storage | null, now = Date.now()): ConnectResult | null {
	const key = connectResultKey(what);
	try {
		const raw = storage?.getItem(key) ?? null;
		if (raw === null) return null;
		storage?.removeItem(key);
		const value = JSON.parse(raw) as { at?: unknown; pages?: unknown; error?: unknown };
		if (typeof value.at !== 'number' || now - value.at > FRESH_MS || value.at > now + 60_000) return null;
		if (typeof value.error === 'string') return { error: readError(value.error) };
		const pages = readAccounts(what, value.pages);
		return pages.length ? { pages } : null;
	} catch {
		return null;
	}
}

/** The accounts connected from this browser, so their titles can be typed too. */
export function rememberedAccounts(platform: ConnectPlatform, storage: Storage | null): ConnectedAccount[] {
	try {
		return readAccounts(platform, JSON.parse(storage?.getItem(accountsKey(platform)) ?? '[]'));
	} catch {
		return [];
	}
}

/** Adds these to them, the newest first; returns the new list. */
export function rememberAccounts(platform: ConnectPlatform, storage: Storage | null, accounts: readonly ConnectedAccount[]): ConnectedAccount[] {
	const before = rememberedAccounts(platform, storage).filter((old) => !accounts.some((one) => one.page === old.page));
	const all = [...accounts, ...before].slice(0, 100);
	try {
		storage?.setItem(accountsKey(platform), JSON.stringify(all));
	} catch {
		/* storage off: known for this visit only */
	}
	return all;
}
