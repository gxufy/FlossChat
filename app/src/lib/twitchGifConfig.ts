export const DEFAULT_TWITCH_GIF_SIZE_PX = 140;
export const MIN_TWITCH_GIF_SIZE_PX = 16;
export const MAX_TWITCH_GIF_SIZE_PX = 512;

/** The generator's GIF size choices, in px. Medium is the default; any other
 * gifSize= value from a link still works and is kept as it is. */
export const TWITCH_GIF_SIZE_PRESETS = [
  { label: 'Small', px: 100 },
  { label: 'Medium', px: DEFAULT_TWITCH_GIF_SIZE_PX },
  { label: 'Large', px: 200 },
] as const;

/** Normalize the public gifSize= setting to a bounded pixel value. */
export function normalizeTwitchGifSize(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
  if (!Number.isFinite(parsed)) return DEFAULT_TWITCH_GIF_SIZE_PX;
  return Math.min(MAX_TWITCH_GIF_SIZE_PX, Math.max(MIN_TWITCH_GIF_SIZE_PX, Math.round(parsed)));
}
