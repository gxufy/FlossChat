import { describe, expect, it } from 'vitest';
import { messageRowStyle } from '@/lib/chatRowShell';
import { MESSAGE_FADE_TRANSITION_MS } from '@/lib/messageFadeScheduler';
import { DEFAULT_STYLE } from '@/lib/viewerCounterConfig';
import { COUNTER_ICON_WIDTH, viewerCounterView } from '@/lib/viewerCounterView';

describe('overlay spacing', () => {
  it('starts chat lines and events in the same column', () => {
    const left = (kind: 'chat' | 'system') => messageRowStyle({ kind, deleted: false }, false, '').margin.split(' ').at(-1);
    expect(left('chat')).toBe('2px');
    expect(left('system')).toBe(left('chat'));
  });

  it('fades a row where it stands and closes its space only once it is gone', () => {
    const style = messageRowStyle({ kind: 'chat', deleted: false }, true, '');
    expect(style).toMatchObject({ opacity: 0, gridTemplateRows: '0fr' });
    expect(style).not.toHaveProperty('transform');
    const timing = (property: string) => style.transition.match(new RegExp(`${property} (\\d+)ms cubic-bezier\\([^)]*\\)(?: (\\d+)ms)?`))!.slice(1).map((ms) => Number(ms ?? 0));
    const [fade] = timing('opacity');
    const [close, wait] = timing('grid-template-rows');
    expect(wait).toBe(fade);
    /* Done exactly when the scheduler takes the row away. */
    expect(wait + close).toBe(MESSAGE_FADE_TRANSITION_MS);
  });

  it('makes each counter logo\'s box as wide as its art, so every gap is the same', () => {
    const view = viewerCounterView({}, { ...DEFAULT_STYLE });
    const height = parseFloat(String(view.iconBox('youtube').height));
    for (const [platform, width] of Object.entries(COUNTER_ICON_WIDTH)) {
      const box = view.iconBox(platform as keyof typeof COUNTER_ICON_WIDTH);
      expect(box.height).toBe(`${height}px`);
      expect(box.width).toBe(`${Math.round(height * width)}px`);
      expect(box.flex).toBe('none');
    }
  });
});
