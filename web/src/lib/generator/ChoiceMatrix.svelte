<script lang="ts" generics="C">
	/*
	 * Several choices with the same options, as a small table: one row per
	 * setting, one column per option. Each row is a group of radio buttons with
	 * one name, so the arrow keys move along a row as in any radio group. A row
	 * without an option for a column leaves that cell empty.
	 */
	import type { Setting as CatalogSetting, SettingValue } from '@/lib/tools/settingTypes';

	type Row = { label: string; setting: CatalogSetting<C> };

	let {
		caption,
		columns,
		rows,
		values,
		onChange,
		idPrefix
	}: {
		caption: string;
		columns: readonly { value: string; label: string }[];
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
			{#each columns as column (column.value)}<th scope="col">{column.label}</th>{/each}
		</tr>
	</thead>
	<tbody>
		{#each rows as row (row.setting.key)}
			{@const name = `${idPrefix}-${row.setting.key}`}
			{@const options = row.setting.type === 'select' ? row.setting.options : []}
			<tr>
				<th scope="row">{row.label}</th>
				{#each columns as column (column.value)}
					{@const option = options.find((candidate) => candidate.value === column.value)}
					<td>
						{#if option}
							<input
								id="{name}-{option.value}"
								class="setting-matrix-radio"
								type="radio"
								{name}
								value={option.value}
								checked={values[row.setting.key] === option.value}
								aria-label="{row.setting.label}: {option.label}"
								disabled={row.setting.disabled === true}
								onchange={() => onChange(row.setting.key, option.value)}
							/>
						{/if}
					</td>
				{/each}
			</tr>
		{/each}
	</tbody>
</table>
