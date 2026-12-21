<script lang="ts">
	export const FONT_PRESETS = [
		{ label: 'Default Sans', value: 'Inter, Segoe UI, sans-serif' },
		{ label: 'Poster Impact', value: 'Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif' },
		{ label: 'Video Title Black', value: '"Segoe UI Black", "Arial Black", sans-serif' },
		{ label: 'Cinema Serif', value: 'Georgia, "Times New Roman", serif' },
		{ label: 'Modern Display', value: '"Trebuchet MS", "Segoe UI", sans-serif' },
		{ label: 'Tech Mono', value: 'Consolas, "Courier New", monospace' }
	];

	export const FONT_SIZES = [
		{ label: '13px', value: '13px' },
		{ label: '16px', value: '16px' },
		{ label: '20px', value: '20px' },
		{ label: '26px', value: '26px' },
		{ label: '36px Title', value: '36px' },
		{ label: '52px Poster', value: '52px' }
	];

	export const POSTER_EFFECTS = [
		{ label: 'Normal Text', value: 'none' },
		{ label: 'Poster Glow', value: 'glow' },
		{ label: '3D Block Shadow', value: 'shadow3d' },
		{ label: 'Gold Gradient', value: 'gradient' },
		{ label: 'Outline Stroke', value: 'outline' }
	];

	const TEXT_COLORS = ['#f4ebdd', '#e3a83f', '#ff5c77', '#34c759', '#00c7ff', '#c084fc'];

	let {
		onaction,
		onfont,
		onsize,
		oncolor,
		onposter,
		isRecording = false,
		dictationStatus = ''
	}: {
		onaction: (action: string) => void;
		onfont: (font: string) => void;
		onsize: (size: string) => void;
		oncolor: (color: string) => void;
		onposter: (effect: string) => void;
		isRecording?: boolean;
		dictationStatus?: string;
	} = $props();

	let currentColor = $state('#f4ebdd');
	let currentFont = $state(FONT_PRESETS[0].value);
	let currentSize = $state('16px');
	let currentEffect = $state('none');

	function keepFocus(e: MouseEvent) {
		e.preventDefault();
	}
</script>

<div class="toolbar">
	<div class="toolbar-row">
		<button
			type="button"
			class="fmt-btn"
			onmousedown={keepFocus}
			onclick={() => onaction('bold')}
			aria-label="Bold"
			title="Bold (Ctrl+B)"
		>
			<strong>B</strong>
		</button>
		<button
			type="button"
			class="fmt-btn italic"
			onmousedown={keepFocus}
			onclick={() => onaction('italic')}
			aria-label="Italic"
			title="Italic (Ctrl+I)"
		>
			<em>I</em>
		</button>
		<button
			type="button"
			class="fmt-btn"
			onmousedown={keepFocus}
			onclick={() => onaction('underline')}
			aria-label="Underline"
			title="Underline (Ctrl+U)"
		>
			<span style="text-decoration: underline;">U</span>
		</button>
		<button
			type="button"
			class="fmt-btn"
			onmousedown={keepFocus}
			onclick={() => onaction('link')}
			aria-label="Link"
			title="Insert Link"
		>
			<svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4">
				<circle cx="7.5" cy="12.5" r="3" />
				<circle cx="12.5" cy="7.5" r="3" />
				<line x1="9" y1="11" x2="11" y2="9" />
			</svg>
		</button>
		<button
			type="button"
			class="fmt-btn"
			onmousedown={keepFocus}
			onclick={() => onaction('list')}
			aria-label="Bulleted list"
			title="Bulleted list"
		>
			<svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4">
				<line x1="7" y1="5" x2="15" y2="5" />
				<line x1="7" y1="9" x2="15" y2="9" />
				<line x1="7" y1="13" x2="15" y2="13" />
				<circle cx="4" cy="5" r="1" fill="currentColor" stroke="none" />
				<circle cx="4" cy="9" r="1" fill="currentColor" stroke="none" />
				<circle cx="4" cy="13" r="1" fill="currentColor" stroke="none" />
			</svg>
		</button>
		<button
			type="button"
			class="fmt-btn"
			onmousedown={keepFocus}
			onclick={() => onaction('checklist')}
			aria-label="Checklist"
			title="Insert Checklist Item"
		>
			<svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4">
				<rect x="3" y="4" width="4" height="4" rx="0.8" />
				<polyline points="3.8,6 4.6,6.8 6.2,5" />
				<line x1="9" y1="6" x2="15" y2="6" />
				<rect x="3" y="11" width="4" height="4" rx="0.8" />
				<line x1="9" y1="13" x2="15" y2="13" />
			</svg>
		</button>

		<div class="divider"></div>

		<select
			class="tb-select"
			aria-label="Font Style"
			title="Font & Video Poster Styles"
			bind:value={currentFont}
			onchange={() => onfont(currentFont)}
		>
			{#each FONT_PRESETS as f (f.label)}
				<option value={f.value}>{f.label}</option>
			{/each}
		</select>

		<select
			class="tb-select size-select"
			aria-label="Font Size"
			title="Text Size"
			bind:value={currentSize}
			onchange={() => onsize(currentSize)}
		>
			{#each FONT_SIZES as s (s.value)}
				<option value={s.value}>{s.label}</option>
			{/each}
		</select>

		<select
			class="tb-select"
			aria-label="Poster Effect"
			title="Video / Poster Text Effect"
			bind:value={currentEffect}
			onchange={() => onposter(currentEffect)}
		>
			{#each POSTER_EFFECTS as p (p.value)}
				<option value={p.value}>{p.label}</option>
			{/each}
		</select>

		<div class="divider"></div>

		<div class="color-group" title="Text Color">
			{#each TEXT_COLORS as c (c)}
				<button
					type="button"
					class="color-swatch"
					class:active={currentColor === c}
					style="background: {c};"
					aria-label="Text color {c}"
					onmousedown={keepFocus}
					onclick={() => {
						currentColor = c;
						oncolor(c);
					}}
				></button>
			{/each}
			<label class="color-picker-wrap" title="Custom Text Color">
				<input
					type="color"
					bind:value={currentColor}
					oninput={() => oncolor(currentColor)}
				/>
				<span class="color-wheel">+</span>
			</label>
		</div>
	</div>

	<div class="toolbar-row secondary">
		<button
			type="button"
			class="pill-btn section-btn"
			onmousedown={keepFocus}
			onclick={() => onaction('section-box')}
			title="Insert a Square / Website Box Section you can style and write inside"
		>
			<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6">
				<rect x="2" y="2" width="12" height="12" rx="2.5" />
			</svg>
			<span>Box Section</span>
		</button>

		<button
			type="button"
			class="pill-btn section-btn"
			onmousedown={keepFocus}
			onclick={() => onaction('section-circle')}
			title="Insert a Circle / Pill Section you can style and write inside"
		>
			<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6">
				<circle cx="8" cy="8" r="6" />
			</svg>
			<span>Circle Section</span>
		</button>

		<div class="divider"></div>

		<button
			type="button"
			class="pill-btn"
			onmousedown={keepFocus}
			onclick={() => onaction('attach')}
			aria-label="Attach Image, PDF, or HTML"
			title="Attach Image, PDF, or HTML (or drag & drop into note)"
		>
			<svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4">
				<rect x="3" y="4" width="12" height="10" rx="1.3" />
				<circle cx="6.8" cy="7.5" r="1.2" fill="currentColor" stroke="none" />
				<path d="M4 13 L7.5 9.5 L10 12 L12.5 9.5 L15 12" />
			</svg>
			<span>Attach</span>
		</button>

		<button
			type="button"
			class="pill-btn voice-btn"
			class:recording={isRecording}
			onmousedown={keepFocus}
			onclick={() => onaction('voice')}
			aria-label="Voice to text"
			title={isRecording ? 'Stop voice dictation' : 'Start voice-to-text dictation'}
		>
			<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">
				<rect x="5.8" y="2" width="4.4" height="7.5" rx="2.2" />
				<path d="M3.5 7.5 A4.5 4.5 0 0 0 12.5 7.5" />
				<line x1="8" y1="12" x2="8" y2="14.5" />
				<line x1="5.8" y1="14.5" x2="10.2" y2="14.5" />
			</svg>
			<span>{isRecording ? 'Listening…' : 'Voice'}</span>
		</button>

		{#if dictationStatus}
			<span class="dictation-status">{dictationStatus}</span>
		{/if}
	</div>
</div>

<style>
	.toolbar {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 8px 16px 10px;
		border-top: 1px solid var(--border-subtle);
		background: rgba(24, 18, 12, 0.7);
	}

	.toolbar-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
	}

	.divider {
		width: 1px;
		height: 20px;
		background: var(--border-subtle);
		margin: 0 5px;
	}

	.fmt-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		min-width: 28px;
		height: 28px;
		padding: 0 5px;
		border-radius: 6px;
		color: var(--text-secondary);
		font-size: 0.85rem;
		transition:
			background-color 0.15s ease,
			color 0.15s ease;
	}

	.fmt-btn:hover {
		background: var(--bg-card-hover);
		color: var(--accent-gold);
	}

	.fmt-btn.italic em {
		font-style: italic;
	}

	.tb-select {
		height: 28px;
		padding: 0 8px;
		border-radius: 6px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		color: var(--text-primary);
		font-size: 0.78rem;
		cursor: pointer;
	}

	.tb-select:hover,
	.tb-select:focus {
		border-color: var(--accent-gold);
		outline: none;
	}

	.size-select {
		max-width: 105px;
	}

	.color-group {
		display: flex;
		align-items: center;
		gap: 5px;
	}

	.color-swatch {
		width: 16px;
		height: 16px;
		border-radius: 50%;
		border: 1.5px solid rgba(255, 255, 255, 0.25);
		transition: transform 0.12s ease;
	}

	.color-swatch:hover {
		transform: scale(1.2);
	}

	.color-swatch.active {
		border-color: #ffffff;
		box-shadow: 0 0 6px rgba(255, 255, 255, 0.6);
	}

	.color-picker-wrap {
		position: relative;
		width: 18px;
		height: 18px;
		border-radius: 50%;
		border: 1px dashed var(--text-secondary);
		display: flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
		font-size: 0.75rem;
		color: var(--text-secondary);
		overflow: hidden;
	}

	.color-picker-wrap input {
		position: absolute;
		inset: 0;
		opacity: 0;
		cursor: pointer;
	}

	.pill-btn {
		display: flex;
		align-items: center;
		gap: 5px;
		height: 28px;
		padding: 0 10px;
		border-radius: 6px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		color: var(--text-secondary);
		font-size: 0.78rem;
		font-weight: 500;
		transition:
			background-color 0.15s ease,
			border-color 0.15s ease,
			color 0.15s ease;
	}

	.pill-btn:hover {
		background: var(--bg-card-hover);
		border-color: var(--accent-gold);
		color: var(--accent-gold);
	}

	.voice-btn.recording {
		background: rgba(225, 85, 85, 0.2);
		border-color: #ff7b7b;
		color: #ff7b7b;
		box-shadow: 0 0 12px rgba(225, 85, 85, 0.4);
		animation: pulse 1.3s ease-in-out infinite;
	}

	.dictation-status {
		margin-left: auto;
		font-size: 0.75rem;
		color: var(--text-secondary);
	}

	@keyframes pulse {
		0%,
		100% {
			box-shadow: 0 0 8px rgba(225, 85, 85, 0.35);
		}
		50% {
			box-shadow: 0 0 16px rgba(225, 85, 85, 0.7);
		}
	}
</style>
