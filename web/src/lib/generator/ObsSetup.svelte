<script lang="ts">
	/*
	 * OBS setup: one card per browser source, each the same three steps (copy
	 * the link, add a Browser source, paste it and set the size) with the exact
	 * values to type, then the tips that apply to both. The links and their
	 * "copied" state belong to the generator, which shares them with the URL
	 * boxes above.
	 */
	type Source = {
		id: 'chat' | 'counter';
		title: string;
		kind: string;
		url: string;
		width: number;
		height: number;
		copied: boolean;
		onCopy: () => void;
		copyLabel: string;
		keepRunning?: boolean;
	};

	let {
		chatUrl,
		counterUrl,
		chatSize,
		counterSize,
		copiedChat,
		copiedCounter,
		onCopyChat,
		onCopyCounter
	}: {
		chatUrl: string;
		counterUrl: string;
		chatSize: { readonly width: number; readonly height: number };
		counterSize: { readonly width: number; readonly height: number };
		copiedChat: boolean;
		copiedCounter: boolean;
		onCopyChat: () => void;
		onCopyCounter: () => void;
	} = $props();

	const sources = $derived<Source[]>([
		{
			id: 'chat',
			title: 'FlossChat',
			kind: 'Chat overlay',
			url: chatUrl,
			width: chatSize.width,
			height: chatSize.height,
			copied: copiedChat,
			onCopy: onCopyChat,
			copyLabel: 'Copy chat link',
			keepRunning: true
		},
		{
			id: 'counter',
			title: 'FlossCounter',
			kind: 'Viewer count',
			url: counterUrl,
			width: counterSize.width,
			height: counterSize.height,
			copied: copiedCounter,
			onCopy: onCopyCounter,
			copyLabel: 'Copy counter link'
		}
	]);
</script>

<div class="obs-grid">
	{#each sources as source (source.id)}
		<article class="obs-card" data-source={source.id} aria-labelledby={`obs-${source.id}-title`}>
			<div class="obs-card-head">
				<h3 id={`obs-${source.id}-title`} class="obs-card-title">{source.title}</h3>
				<span class="obs-card-kind">{source.kind}</span>
			</div>
			<ol class="obs-steps">
				<li class="obs-step">
					<span class="obs-step-num" aria-hidden="true">1</span>
					<div class="obs-step-body">
						<p class="obs-step-title">Copy your link</p>
						<button type="button" class="obs-copy{source.copied ? ' ok' : ''}" onclick={source.onCopy}
							>{source.copied ? '✓ Copied' : source.copyLabel}</button
						>
					</div>
				</li>
				<li class="obs-step">
					<span class="obs-step-num" aria-hidden="true">2</span>
					<div class="obs-step-body">
						<p class="obs-step-title">In OBS, add a Browser source</p>
						<p class="obs-path">
							<span class="obs-key">Sources</span><span class="obs-path-sep" aria-hidden="true">›</span><span
								class="obs-key">+</span
							><span class="obs-path-sep" aria-hidden="true">›</span><span class="obs-key">Browser</span>
						</p>
					</div>
				</li>
				<li class="obs-step">
					<span class="obs-step-num" aria-hidden="true">3</span>
					<div class="obs-step-body">
						<p class="obs-step-title">Paste the link and set the size</p>
						<dl class="obs-fields">
							<div class="obs-field obs-field-url">
								<dt>URL</dt>
								<dd title={source.url}>{source.url}</dd>
							</div>
							<div class="obs-field">
								<dt>Width</dt>
								<dd>{source.width}</dd>
							</div>
							<div class="obs-field">
								<dt>Height</dt>
								<dd>{source.height}</dd>
							</div>
						</dl>
					</div>
				</li>
			</ol>
			{#if source.keepRunning}
				<p class="obs-warn">
					<span class="obs-warn-icon" aria-hidden="true">!</span><span
						>Keep <strong>Shutdown source when not visible</strong> off. Otherwise switching scenes restarts the chat
						and recent messages are lost.</span
					>
				</p>
			{/if}
		</article>
	{/each}
</div>

<ul class="obs-tips">
	<li>
		<span class="obs-tip-icon obs-tip-ok" aria-hidden="true">✓</span><span
			>The backgrounds are already transparent. No custom CSS needed.</span
		>
	</li>
	<li>
		<span class="obs-tip-icon" aria-hidden="true">↻</span><span
			>Changed a setting? Copy the link again and paste it over the old one in OBS.</span
		>
	</li>
	<li>
		<span class="obs-tip-icon" aria-hidden="true">i</span><span
			>The preview’s background buttons only change this page, never OBS.</span
		>
	</li>
</ul>
