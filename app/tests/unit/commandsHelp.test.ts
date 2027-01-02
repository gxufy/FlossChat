/* The generator's Commands & help must list exactly the commands the overlay
 * understands, each in one place, and what it says about who can use them must
 * match the dispatcher's own rules. */
import { describe, expect, it } from 'vitest';
import {
  COMMAND_SECTIONS,
  UNLISTED_COMMANDS,
  chipCopyText,
  chipWords,
  rowMatches,
} from '@/components/classic/commandsHelp';
import { MULTICHAT_COMMANDS, MULTICHAT_COMMAND_TRIGGER } from '@/lib/multichatCommands';
import { MULTICHAT_PERMITTED_COMMANDS, parseMultichatCommand } from '@/lib/multichatCommandRuntimeCore';

const rows = COMMAND_SECTIONS.flatMap((section) => section.rows);

describe('Commands & help', () => {
  it('shows every command of what the generator offers, each in exactly one row', () => {
    const rowOf = new Map<string, string>();
    for (const row of rows) {
      for (const chip of row.chips) {
        const earlier = rowOf.get(chip.name);
        expect(earlier === undefined || earlier === row.id, `${chip.name} is in ${earlier} and ${row.id}`).toBe(true);
        rowOf.set(chip.name, row.id);
      }
    }
    expect([...rowOf.keys(), ...UNLISTED_COMMANDS].sort()).toEqual(MULTICHAT_COMMANDS.map((command) => command.name).sort());
  });

  it('copies commands the overlay parses as written', () => {
    for (const row of rows) {
      for (const chip of row.chips) {
        const text = chipCopyText(MULTICHAT_COMMAND_TRIGGER, chip);
        expect(text.startsWith(`${MULTICHAT_COMMAND_TRIGGER} ${chipWords(chip)}`)).toBe(true);
        expect(text.endsWith(' ')).toBe(Boolean(chip.arg));
        const parsed = parseMultichatCommand(`${text}${chip.arg ? 'x' : ''}`.trim());
        expect(parsed?.name, text).toBe(chip.name);
      }
    }
  });

  it('marks who can use a command the way the dispatcher allows it', () => {
    const who = (name: string) => rows.find((row) => row.chips.some((chip) => chip.name === name))?.who;
    expect(who('permit')).toBe('broadcaster');
    expect(who('unpermit')).toBe('broadcaster');
    expect(who('paint')).toBe('anyone');
    expect(rows.filter((row) => row.who === 'anyone').flatMap((row) => row.chips.map((chip) => chip.name))).toEqual([
      'paint',
      'paint',
      'paint',
      'paint',
      'paint',
      'paint',
    ]);
    /* The Helpers note promises a permitted viewer the Chat, Platform and
       Alert controls, and nothing from On screen or Helpers. */
    const section = (id: string) => COMMAND_SECTIONS.find((entry) => entry.id === id)!;
    for (const id of ['on-screen', 'helpers', 'everyone']) {
      for (const row of section(id).rows) {
        for (const chip of row.chips) expect(MULTICHAT_PERMITTED_COMMANDS.has(chip.name), chip.name).toBe(false);
      }
    }
    for (const id of ['platforms']) {
      for (const row of section(id).rows) {
        for (const chip of row.chips) expect(MULTICHAT_PERMITTED_COMMANDS.has(chip.name), chip.name).toBe(true);
      }
    }
  });

  it('finds a row by its words, its command, or the command’s own description', () => {
    const describe = (name: string) => {
      const command = MULTICHAT_COMMANDS.find((entry) => entry.name === name)!;
      return [command.summary, command.detail ?? '', ...(command.aliases ?? [])].join(' ');
    };
    const matching = (needle: string) => rows.filter((row) => rowMatches(row, needle, describe)).map((row) => row.id);
    expect(matching('')).toHaveLength(rows.length);
    expect(matching('wipe')).toEqual(['clear']);
    expect(matching('freeze')).toContain('pause');
    expect(matching('tiktokoff')).toEqual(['tiktok']);
    expect(matching('vine-boom')).toEqual(['yt']);
  });
});
