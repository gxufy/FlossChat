import { runFixedProviderWork } from './fixedProviderProxy';

/* A badge service's whole list, held here for everyone. It is asked for again
   once it is half an hour old, while the old list goes on being given out, so
   a slow or broken service holds nobody up. A list the service can't replace
   is kept for a day. */
export const BADGE_LIST_FRESH_MS = 30 * 60_000;
export const BADGE_LIST_KEEP_MS = 24 * 60 * 60_000;
export const BADGE_LIST_RETRY_MS = 60_000;

export type BadgeListCopy<T> = {
  /** The list, from here when there is one. Rejects when there is none to give. */
  get(clientKey: string): Promise<T>;
  resetForTests(): void;
};

/** `load` asks the service, and throws when its answer is no use. */
export function createBadgeListCopy<T>(key: string, load: () => Promise<T>): BadgeListCopy<T> {
  let copy: { list: T; at: number } | null = null;
  let askAgainAt = 0;

  async function ask(clientKey: string): Promise<T> {
    const list = await runFixedProviderWork({ key, clientKey, run: load });
    copy = { list, at: Date.now() };
    return list;
  }

  return {
    async get(clientKey) {
      const now = Date.now();
      if (!copy || now - copy.at >= BADGE_LIST_KEEP_MS) return ask(clientKey);
      if (now - copy.at >= BADGE_LIST_FRESH_MS && now >= askAgainAt) {
        askAgainAt = now + BADGE_LIST_RETRY_MS;
        ask(clientKey).catch(() => { /* The copy stands in; asked again in a minute. */ });
      }
      return copy.list;
    },
    resetForTests() {
      copy = null;
      askAgainAt = 0;
    },
  };
}
