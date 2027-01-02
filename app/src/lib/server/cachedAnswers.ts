/* Answers from other services, each shared by everyone who asks for it within a while. */
const ANSWERS_MAX = 256;

export type Cached<T> = { until: number; answer: Promise<T> };

/** Shares an answer for a while. A failure is asked again at once, unless `keepFailure` says for how long not. */
export function cached<T>(
  cache: Map<string, Cached<T>>, key: string, maxAgeMs: number, ask: () => Promise<T>, keepFailure?: (error: unknown) => number,
): Promise<T> {
  const last = cache.get(key);
  if (last && Date.now() < last.until) return last.answer;
  const answer = ask();
  cache.delete(key);
  const entry = { until: Date.now() + maxAgeMs, answer };
  cache.set(key, entry);
  answer.catch((error: unknown) => {
    const keep = keepFailure?.(error) ?? 0;
    if (keep) entry.until = Date.now() + keep;
    else if (cache.get(key) === entry) cache.delete(key);
  });
  while (cache.size > ANSWERS_MAX) cache.delete(cache.keys().next().value!);
  return answer;
}
