/*
 * Finding a setting by what it is called, or by what someone would call it.
 * Every word typed must match the setting: its label first, then the place it
 * sits (a tab or section) and a few everyday words for it ("outline" finds
 * Stroke). British and American spellings find the same settings. A word of four letters or more may be one letter off, so a typo
 * still finds the closest setting.
 */

export type SettingSearchItem = {
	/** The setting's catalog key. */
	key: string;
	/** Its label, as the row shows it. */
	label: string;
	/** Where it sits: a tab or a section. */
	place: string;
	/** Other words that should find it. */
	terms?: string;
};

/* Everyday words for each setting, by catalog key (chat and counter share
   keys where they share a setting). */
export const SETTING_SEARCH_TERMS: Readonly<Record<string, string>> = {
	font: 'typeface family google custom',
	googleFont: 'custom google typeface family',
	fontWeight: 'bold weight thickness heavy light thin',
	textTransform: 'uppercase lowercase caps capitalize capital letters',
	fontItalic: 'italic slanted',
	fontColor: 'color text white',
	textSize: 'font text bigger smaller large small medium',
	stroke: 'outline border edge',
	textShadow: 'shadow glow drop',
	bgColor: 'backdrop color fill transparent',
	sevenTVEmotesEnabled: '7tv seventv',
	bttvEmotesEnabled: 'betterttv',
	ffzEmotesEnabled: 'frankerfacez',
	sevenTVCosmeticsEnabled: '7tv seventv paints name paint badges',
	paintShadows: '7tv seventv paint',
	jiltvEmotesEnabled: 'jiltv',
	jiltvCosmeticsEnabled: 'jiltv paints name paint badges',
	jiltvPaintShadows: 'jiltv paint',
	solrinoPaintsEnabled: 'name paint cosmetics',
	solrinoPaintShadows: 'paint',
	bttvPaintsEnabled: 'betterttv name paint effect cosmetics',
	chatterinoPlusPaintsEnabled: 'chatterino plus name paint cosmetics',
	bttvPaintShadows: 'betterttv paint glow',
	chatterinoPlusPaintShadows: 'chatterino plus paint',
	emoteScale: 'emotes size bigger smaller',
	gifSize: 'gifs animated twitch bigger smaller',
	showCommunityBadges: 'supporter flosschat',
	pronouns: 'he him she her they them gender',
	hideBadges: 'remove off',
	twitchBadges: 'subscriber subs sub only moderator vip',
	youtubeBadges: 'members member subscriber subs sub only moderator',
	kickBadges: 'subscriber subs sub only moderator vip',
	tiktokBadges: 'subscriber subs sub only moderator',
	rumbleBadges: 'subscriber subs sub only moderator locals',
	xBadges: 'twitter check mark verified',
	animation: 'slide motion scroll animate',
	entryAnimation: 'slide in left right animation new',
	sourceTag: 'icon logo label dot',
	fadeEnabled: 'disappear timeout remove old hide',
	fade: 'disappear timeout seconds old',
	replyStyle: 'replies thread',
	hideNames: 'usernames anonymous',
	mentionColor: 'mention ping highlight color @',
	showSystemMsgs: 'events subs gifts raids follows alerts',
	showFirstMessages: 'new chatter first time',
	showRedeems: 'channel points rewards',
	modAction: 'mod ban timeout deleted delete',
	sharedChatEnabled: 'collab',
	restoreOnReload: 'refresh history keep',
	maxMessageLines: 'restore refresh history limit',
	maxMessageAge: 'restore refresh history old',
	permittedBots: 'permitted allow nightbot streamelements filter',
	userBL: 'username blacklist block ignore filter list',
	prefixBL: 'commands ! prefix blacklist filter block ignore',
	combined: 'total sum all',
	icons: 'platform logos',
	bg: 'pill background backdrop',
	align: 'alignment left center right position'
};

const RESULT_LIMIT = 6;

function words(text: string): string[] {
	return text
		.toLowerCase()
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/colour/g, 'color')
		.replace(/centre/g, 'center')
		.split(/[^a-z0-9@!]+/)
		.filter(Boolean);
}

/** Letters to change, add, remove or swap with the next to turn `a` into `b`. */
function editDistance(a: string, b: string): number {
	const rows: number[][] = [Array.from({ length: b.length + 1 }, (_, index) => index)];
	for (let i = 1; i <= a.length; i += 1) {
		const row = [i];
		for (let j = 1; j <= b.length; j += 1) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			row[j] = Math.min(rows[i - 1][j] + 1, row[j - 1] + 1, rows[i - 1][j - 1] + cost);
			/* "shadwo": two letters typed the wrong way round count as one slip. */
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
				row[j] = Math.min(row[j], rows[i - 2][j - 2] + 1);
			}
		}
		rows.push(row);
	}
	return rows[a.length][b.length];
}

/** One letter off the whole word, or off its start (a word still being typed). */
function nearly(token: string, word: string): boolean {
	if (token.length < 4) return false;
	return editDistance(token, word) <= 1 || editDistance(token, word.slice(0, token.length)) <= 1;
}

/** How well one typed word matches a list of words, 0 for not at all. */
function wordScore(token: string, list: readonly string[], weight: number): number {
	let best = 0;
	for (const word of list) {
		const score =
			word === token ? 4
			: word.startsWith(token) ? 3
			: token.length >= 3 && word.includes(token) ? 2
			: nearly(token, word) ? 1
			: 0;
		if (score > best) best = score;
	}
	return best * weight;
}

/** The settings that match `query`, best first, at most six. */
export function searchSettings(
	items: readonly SettingSearchItem[],
	query: string,
	limit = RESULT_LIMIT
): SettingSearchItem[] {
	const tokens = words(query);
	if (!tokens.length) return [];
	const scored: { item: SettingSearchItem; score: number; index: number }[] = [];
	items.forEach((item, index) => {
		const label = words(item.label);
		const other = words(`${item.place} ${item.terms ?? ''}`);
		let total = 0;
		for (const token of tokens) {
			const score = Math.max(wordScore(token, label, 1), wordScore(token, other, 0.5));
			if (score === 0) return;
			total += score;
		}
		scored.push({ item, score: total, index });
	});
	return scored
		.sort((a, b) => b.score - a.score || a.index - b.index)
		.slice(0, limit)
		.map(({ item }) => item);
}
