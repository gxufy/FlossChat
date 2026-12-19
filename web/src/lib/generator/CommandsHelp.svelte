<script lang="ts">
	/*
	 * Commands & help: how to use the chat commands, then every command grouped
	 * by what it's for (commandsHelp.ts), each with a plain label. A command
	 * chip copies the whole thing, ready to paste into chat. Search filters
	 * the rows. The commands themselves come from the overlay parser
	 * (MULTICHAT_COMMANDS); this is presentation only.
	 */
	import { MULTICHAT_COMMANDS, MULTICHAT_COMMAND_TRIGGER } from '@/lib/multichatCommands';
	import {
		COMMAND_SECTIONS,
		chipCopyText,
		chipWords,
		rowMatches,
		type CommandChip
	} from '@/components/classic/commandsHelp';
	import PlatformMark from '#lib/site/PlatformMark.svelte';

	const COPIED_MS = 1_500;

	const DESCRIPTIONS = new Map(
		MULTICHAT_COMMANDS.map((command) => [
			command.name,
			[command.summary, command.detail ?? '', ...(command.aliases ?? [])].join(' ')
		])
	);
	const describe = (name: string) => DESCRIPTIONS.get(name) ?? '';

	let query = $state('');
	let copied = $state<string | null>(null);
	let timer: ReturnType<typeof setTimeout> | null = null;

	const needle = $derived(query.trim().toLowerCase());
	const sections = $derived(
		COMMAND_SECTIONS.map((section) => ({
			...section,
			rows: section.rows.filter((row) => rowMatches(row, needle, describe))
		})).filter((section) => section.rows.length)
	);

	function copy(chip: CommandChip) {
		const text = chipCopyText(MULTICHAT_COMMAND_TRIGGER, chip);
		void navigator.clipboard?.writeText(text);
		copied = text;
		if (timer) clearTimeout(timer);
		timer = setTimeout(() => (copied = null), COPIED_MS);
	}

	$effect(() => () => {
		if (timer) clearTimeout(timer);
	});
</script>

<div class="cmds">
	<div class="cmds-how">
		<div class="cmds-how-steps">
			<p class="cmds-how-line">
				Type in your stream’s chat:
				<code class="cmds-example"
					><span class="cmds-example-trigger">{MULTICHAT_COMMAND_TRIGGER}</span> <span
						class="cmds-example-word">clear</span
					></code
				>
			</p>
			<p class="cmds-how-who">
				Works for <strong>you and your mods</strong>. Click any command to copy it.
			</p>
		</div>
		<input
			type="search"
			class="cmds-search"
			placeholder="Search commands"
			aria-label="Search commands"
			bind:value={query}
		/>
	</div>

	{#if sections.length}
		<div class="cmds-grid">
			{#each sections as section (section.id)}
				<section class="cmds-section" data-section={section.id} aria-labelledby={`cmds-${section.id}`}>
					<h3 class="cmds-section-title" id={`cmds-${section.id}`}>{section.title}</h3>
					{#if section.note}<p class="cmds-section-note">{section.note}</p>{/if}
					<ul class="cmds-rows">
						{#each section.rows as row (row.id)}
							<li class="cmds-row" data-row={row.id}>
								<div class="cmds-what">
									<span class="cmds-label"
										>{#if row.platform}<span class="cmds-platform"><PlatformMark platform={row.platform} /></span
											>{/if}{row.label}{#if row.who === 'broadcaster'}<span class="cmds-who">Broadcaster only</span
											>{:else if row.who === 'anyone'}<span class="cmds-who cmds-who-anyone">Anyone</span>{/if}</span
									>
									{#if row.hint}<span class="cmds-hint">{row.hint}</span>{/if}
								</div>
								<div class="cmds-chips">
									{#each row.chips as chip (chipWords(chip))}
										{@const text = chipCopyText(MULTICHAT_COMMAND_TRIGGER, chip)}
										<button
											type="button"
											class="cmds-chip{copied === text ? ' ok' : ''}"
											data-command={chip.name}
											onclick={() => copy(chip)}
											aria-label={`Copy ${text.trim()}${chip.arg ? ` followed by the ${chip.arg}` : ''}`}
											><code>{chipWords(chip)}{#if chip.arg}<span class="cmds-arg">{chip.arg}</span>{/if}</code
											>{#if copied === text}<span class="cmds-copied" aria-hidden="true">✓</span>{/if}</button
										>
									{/each}
								</div>
							</li>
						{/each}
					</ul>
				</section>
			{/each}
		</div>
	{:else}
		<p class="cmds-empty">Nothing matches “{query.trim()}”.</p>
	{/if}

	<p class="sr-only" role="status" aria-live="polite">
		{copied ? `${copied.trim()} copied to the clipboard.` : ''}
	</p>
</div>
