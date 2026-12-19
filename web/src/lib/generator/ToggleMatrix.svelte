<script lang="ts" generics="C">
	/*
	 * On/off settings that share their columns, as a small table: one row per
	 * provider, one column per kind of thing it adds. Each switch is its
	 * setting's own checkbox, named by the setting's full label, so it reads the
	 * same to a screen reader as the stacked switch it replaces.
	 */
	import type { Setting as CatalogSetting, SettingValue } from '@/lib/tools/settingTypes';

	type Row = { label: string; cells: readonly (CatalogSetting<C> | null)[] };

	let {
		caption,
		columns,
		rows,
		values,
		onChange,
		idPrefix
	}: {
		caption: string;
		columns: readonly string[];
		rows: readonly Row[];
		values: C;
		onChange: (key: keyof C & string, next: SettingValue) => void;
		idPrefix: string;
	} = $props();
</script>

<table class="setting-matrix">
	<caption class="sr-only">{caption}</caption>
	<thead>
		<tr>
			<td></td>
			{#each columns as column (column)}<th scope="col">{column}</th>{/each}
		</tr>
	</thead>
	<tbody>
		{#each rows as row (row.label)}
			<tr>
				<th scope="row">{row.label}</th>
				{#each row.cells as setting, index (setting?.key ?? index)}
					<td>
						{#if setting && !setting.hidden}
							{@const inputId = `${idPrefix}-${setting.key}`}
							<span class="toggle">
								<input
									id={inputId}
									type="checkbox"
									checked={Boolean(values[setting.key])}
									aria-label={setting.label}
									aria-describedby={setting.description ? `${inputId}-desc` : undefined}
									disabled={setting.disabled === true}
									onchange={(event) => onChange(setting.key, event.currentTarget.checked)}
								/>
								<span class="toggle-slider" aria-hidden="true"></span>
							</span>
							{#if setting.description}
								<span id="{inputId}-desc" class="sr-only">{setting.description}</span>
							{/if}
						{/if}
					</td>
				{/each}
			</tr>
		{/each}
	</tbody>
</table>
