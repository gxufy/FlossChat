<script lang="ts" generics="C">
	/*
	 * On/off settings of one kind, as a row of chips: one per service that has
	 * it. Each chip is its setting's own checkbox, named by the setting's full
	 * label, so it reads the same to a screen reader as a stacked switch.
	 */
	import type { Setting as CatalogSetting, SettingValue } from '@/lib/tools/settingTypes';

	let {
		label,
		chips,
		values,
		onChange,
		idPrefix
	}: {
		label: string;
		chips: readonly { label: string; setting: CatalogSetting<C> }[];
		values: C;
		onChange: (key: keyof C & string, next: SettingValue) => void;
		idPrefix: string;
	} = $props();
</script>

<fieldset class="toggle-chips">
	<legend>{label}</legend>
	<div class="toggle-chips-row">
		{#each chips as chip (chip.setting.key)}
			{@const inputId = `${idPrefix}-${chip.setting.key}`}
			<label class="toggle-chip" class:is-wide={chip.label.length > 9} title={chip.setting.description}>
				<input
					id={inputId}
					type="checkbox"
					checked={Boolean(values[chip.setting.key])}
					aria-label={chip.setting.label}
					aria-describedby={chip.setting.description ? `${inputId}-desc` : undefined}
					disabled={chip.setting.disabled === true}
					onchange={(event) => onChange(chip.setting.key, event.currentTarget.checked)}
				/>
				<span class="toggle-chip-dot" aria-hidden="true"></span>
				{chip.label}
			</label>
			{#if chip.setting.description}
				<span id="{inputId}-desc" class="sr-only">{chip.setting.description}</span>
			{/if}
		{/each}
	</div>
</fieldset>
