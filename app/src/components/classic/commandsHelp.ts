/* Commands & help: the generator's guide to the overlay's chat commands,
   grouped by what a streamer wants to do. Every command the overlay parser
   knows (MULTICHAT_COMMANDS) appears exactly once, but for those of the
   platforms the generator doesn't offer (UNLISTED_COMMANDS); a test checks it. */
import type { Platform } from '@/lib/types';

export const UNLISTED_COMMANDS: readonly string[] = ['facebookoff', 'facebookon', 'instagramoff', 'instagramon'];

/** One command as shown and copied: `words` after the trigger (the command
 *  name unless a fixed argument is part of it), and a placeholder for an
 *  argument the streamer fills in. */
export type CommandChip = {
  readonly name: string;
  readonly words?: string;
  readonly arg?: string;
};

export type CommandRow = {
  readonly id: string;
  /** What it does, in plain words. */
  readonly label: string;
  /** A second, smaller line where the command takes options. */
  readonly hint?: string;
  /** Only where it differs from "you and your mods". */
  readonly who?: 'broadcaster' | 'anyone';
  /** Shown with the platform's logo. */
  readonly platform?: Platform;
  readonly chips: readonly CommandChip[];
};

export type CommandSection = {
  readonly id: string;
  readonly title: string;
  readonly note?: string;
  readonly rows: readonly CommandRow[];
};

export const COMMAND_SECTIONS: readonly CommandSection[] = [
  {
    id: 'chat',
    title: 'Chat',
    rows: [
      { id: 'clear', label: 'Wipe the chat', chips: [{ name: 'clear' }] },
      { id: 'pause', label: 'Freeze / unfreeze new messages', chips: [{ name: 'pause' }, { name: 'resume' }, { name: 'togglepause' }] },
      { id: 'hide', label: 'Hide / show the chat', chips: [{ name: 'hide' }, { name: 'show' }] },
      { id: 'refresh', label: 'Reload the emotes', chips: [{ name: 'refresh' }] },
      { id: 'reload', label: 'Restart the overlay', chips: [{ name: 'reload' }] },
      { id: 'ping', label: 'Check it’s working', hint: 'Shows “Pong!”', chips: [{ name: 'ping' }] },
    ],
  },
  {
    id: 'platforms',
    title: 'Platforms',
    rows: [
      { id: 'kick', label: 'Kick chat', platform: 'kick', chips: [{ name: 'kickoff' }, { name: 'kickon' }] },
      { id: 'twitch', label: 'Twitch chat', platform: 'twitch', chips: [{ name: 'twitchoff' }, { name: 'twitchon' }] },
      { id: 'youtube', label: 'YouTube chat', platform: 'youtube', chips: [{ name: 'youtubeoff' }, { name: 'youtubeon' }] },
      { id: 'tiktok', label: 'TikTok chat', platform: 'tiktok', chips: [{ name: 'tiktokoff' }, { name: 'tiktokon' }] },
      { id: 'rumble', label: 'Rumble chat', platform: 'rumble', chips: [{ name: 'rumbleoff' }, { name: 'rumbleon' }] },
      { id: 'x', label: 'X chat', platform: 'x', chips: [{ name: 'xoff' }, { name: 'xon' }] },
      { id: 'shared', label: 'Shared Chat', platform: 'twitch', chips: [{ name: 'sharedoff' }, { name: 'sharedon' }] },
    ],
  },
  {
    id: 'on-screen',
    title: 'On screen',
    rows: [
      { id: 'img', label: 'Show a picture or emote', hint: 'Add -t 10 for 10 seconds', chips: [{ name: 'img', arg: 'link or emote' }] },
      { id: 'yt', label: 'Play a YouTube clip', hint: 'Or bruh, vine-boom, dc-ping, rickroll, win-error', chips: [{ name: 'yt', arg: 'link' }] },
      { id: 'tts', label: 'Read a message out loud', chips: [{ name: 'tts', arg: 'message' }] },
      { id: 'stop', label: 'Stop everything on screen', chips: [{ name: 'stop' }] },
    ],
  },
  {
    id: 'alerts',
    title: 'Alerts & look',
    rows: [
      { id: 'events', label: 'Alerts', hint: 'Or one kind: events raids off', chips: [{ name: 'events', words: 'events off' }, { name: 'events', words: 'events on' }] },
      { id: 'animation', label: 'Message animations', hint: 'auto pauses them in a very busy chat', chips: [{ name: 'animation', words: 'animation off' }, { name: 'animation', words: 'animation on' }, { name: 'animation', words: 'animation auto' }] },
      { id: 'counterbg', label: 'FlossCounter background', chips: [{ name: 'counterbgoff' }, { name: 'counterbgon' }] },
    ],
  },
  {
    id: 'helpers',
    title: 'Helpers',
    note: 'Until the overlay restarts.',
    rows: [
      { id: 'permit', label: 'Let a viewer use commands', who: 'broadcaster', chips: [{ name: 'permit', arg: 'name' }] },
      { id: 'unpermit', label: 'Take it away again', who: 'broadcaster', chips: [{ name: 'unpermit', arg: 'name' }] },
      { id: 'permitted', label: 'See who’s allowed', chips: [{ name: 'permitted' }] },
    ],
  },
  {
    id: 'everyone',
    title: 'For your viewers',
    rows: [
      { id: 'paint', label: 'Pick which paint your name shows', hint: 'If you wear more than one', who: 'anyone', chips: [{ name: 'paint', words: 'paint 7tv' }, { name: 'paint', words: 'paint jiltv' }, { name: 'paint', words: 'paint solrino' }, { name: 'paint', words: 'paint bttv' }, { name: 'paint', words: 'paint chatterino+' }, { name: 'paint', words: 'paint auto' }] },
    ],
  },
];

/** What a chip shows and copies after the trigger. */
export function chipWords(chip: CommandChip): string {
  return chip.words ?? chip.name;
}

/** The text a chip puts on the clipboard: ready to paste into chat, with a
 *  space left for the argument when there is one. */
export function chipCopyText(trigger: string, chip: CommandChip): string {
  return `${trigger} ${chipWords(chip)}${chip.arg ? ' ' : ''}`;
}

/** Whether a row matches a search: its words, its commands, and the
 *  command's own description (so "freeze" finds pause). */
export function rowMatches(row: CommandRow, needle: string, describe: (name: string) => string): boolean {
  if (!needle) return true;
  const text = [
    row.label,
    row.hint ?? '',
    ...row.chips.map((chip) => `${chipWords(chip)} ${chip.arg ?? ''} ${describe(chip.name)}`),
  ].join(' ').toLowerCase();
  return text.includes(needle);
}
