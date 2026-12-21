<script lang="ts">
	import { onMount } from 'svelte';

	export const RAIL_FONT_PRESETS = [
		{ label: 'Default Sans', short: 'Sans', value: 'Inter, Segoe UI, sans-serif' },
		{
			label: 'Poster Impact',
			short: 'Imp',
			value: 'Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif'
		},
		{
			label: 'Title Black',
			short: 'Blk',
			value: '"Segoe UI Black", "Arial Black", sans-serif'
		},
		{ label: 'Cinema Serif', short: 'Ser', value: 'Georgia, "Times New Roman", serif' },
		{ label: 'Modern Display', short: 'Mod', value: '"Trebuchet MS", "Segoe UI", sans-serif' },
		{ label: 'Tech Mono', short: 'Mono', value: 'Consolas, "Courier New", monospace' }
	];

	export const RAIL_TEXT_COLORS = [
		'#f4ebdd',
		'#e3a83f',
		'#ff5c77',
		'#34c759',
		'#00c7ff',
		'#c084fc'
	];

	const MIN_SIZE = 12;
	const MAX_SIZE = 52;

	let {
		currentSize = '16px',
		currentColor = '#f4ebdd',
		currentFont = RAIL_FONT_PRESETS[0].value,
		onsize,
		oncolor,
		onfont
	}: {
		currentSize?: string;
		currentColor?: string;
		currentFont?: string;
		onsize: (size: string) => void;
		oncolor: (color: string) => void;
		onfont: (font: string) => void;
	} = $props();

	let openPanel = $state<'none' | 'color' | 'font'>('none');
	let scrubbing = $state(false);
	let trackEl: HTMLDivElement | undefined = $state();
	let railTopPx = $state<number | null>(null);

	const sizeNum = $derived.by(() => {
		const n = parseInt(currentSize, 10);
		return Number.isFinite(n) ? Math.max(MIN_SIZE, Math.min(MAX_SIZE, n)) : 16;
	});

	// 0 = bottom (MIN_SIZE), 1 = top (MAX_SIZE)
	const ratio = $derived((sizeNum - MIN_SIZE) / (MAX_SIZE - MIN_SIZE));

	function keepFocus(e: Event) {
		e.preventDefault();
	}

	function applySizeFromClientY(clientY: number) {
		if (!trackEl) return;
		const rect = trackEl.getBoundingClientRect();
		if (rect.height <= 0) return;
		// Top of track = MAX_SIZE, bottom of track = MIN_SIZE
		const rel = 1 - (clientY - rect.top) / rect.height;
		const clamped = Math.max(0, Math.min(1, rel));
		const nextPx = Math.round(MIN_SIZE + clamped * (MAX_SIZE - MIN_SIZE));
		if (nextPx !== sizeNum) {
			onsize(`${nextPx}px`);
		}
	}

	function onTrackPointerDown(e: PointerEvent) {
		e.preventDefault();
		openPanel = 'none';
		scrubbing = true;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		applySizeFromClientY(e.clientY);
	}

	function onTrackPointerMove(e: PointerEvent) {
		if (!scrubbing) return;
		e.preventDefault();
		applySizeFromClientY(e.clientY);
	}

	function onTrackPointerUp(e: PointerEvent) {
		if (!scrubbing) return;
		scrubbing = false;
		try {
			(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
		} catch {
			// ignore
		}
	}

	function onTrackWheel(e: WheelEvent) {
		e.preventDefault();
		const delta = e.deltaY < 0 ? 2 : -2;
		const nextPx = Math.max(MIN_SIZE, Math.min(MAX_SIZE, sizeNum + delta));
		if (nextPx !== sizeNum) {
			onsize(`${nextPx}px`);
		}
	}

	function stepSize(delta: number) {
		const nextPx = Math.max(MIN_SIZE, Math.min(MAX_SIZE, sizeNum + delta));
		if (nextPx !== sizeNum) {
			onsize(`${nextPx}px`);
		}
	}

	// Keep the vertical rail centered in the *visible* viewport above the iOS keyboard.
	onMount(() => {
		const syncRailPosition = () => {
			const vv = window.visualViewport;
			if (!vv) {
				railTopPx = null;
				return;
			}
			// Center inside the visible viewport, clamped so it never collides with header
			const center = vv.offsetTop + vv.height * 0.5;
			const minTop = vv.offsetTop + 145;
			const maxTop = vv.offsetTop + vv.height - 135;
			railTopPx = Math.max(minTop, Math.min(maxTop, center));
		};

		syncRailPosition();
		const vv = window.visualViewport;
		vv?.addEventListener('resize', syncRailPosition);
		vv?.addEventListener('scroll', syncRailPosition);
		window.addEventListener('resize', syncRailPosition);
		return () => {
			vv?.removeEventListener('resize', syncRailPosition);
			vv?.removeEventListener('scroll', syncRailPosition);
			window.removeEventListener('resize', syncRailPosition);
		};
	});
</script>

{#if openPanel !== 'none'}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="rail-dismiss"
		onmousedown={keepFocus}
		onclick={() => (openPanel = 'none')}
	></div>
{/if}

<aside
	class="mobile-style-rail"
	class:scrubbing
	style={railTopPx !== null ? `top: ${railTopPx}px;` : undefined}
	aria-label="Quick text style controls"
>
	<!-- Live size bubble while scrolling/dragging -->
	{#if scrubbing}
		<div class="size-bubble" aria-live="polite">
			<span class="size-bubble-val">{sizeNum}px</span>
		</div>
	{/if}

	<!-- Color popover -->
	{#if openPanel === 'color'}
		<div class="rail-popover color-popover" role="dialog" aria-label="Text color">
			{#each RAIL_TEXT_COLORS as c (c)}
				<button
					type="button"
					class="pop-swatch"
					class:active={currentColor.toLowerCase() === c.toLowerCase()}
					style="background: {c};"
					aria-label="Color {c}"
					onmousedown={keepFocus}
					onclick={() => {
						oncolor(c);
						openPanel = 'none';
					}}
				></button>
			{/each}
			<label class="pop-custom-color" title="Custom color">
				<input
					type="color"
					value={currentColor}
					oninput={(e) => oncolor(e.currentTarget.value)}
				/>
				<span>+</span>
			</label>
		</div>
	{/if}

	<!-- Font family popover -->
	{#if openPanel === 'font'}
		<div class="rail-popover font-popover" role="dialog" aria-label="Font style">
			{#each RAIL_FONT_PRESETS as preset (preset.label)}
				<button
					type="button"
					class="pop-font-item"
					class:active={currentFont === preset.value}
					style="font-family: {preset.value};"
					onmousedown={keepFocus}
					onclick={() => {
						onfont(preset.value);
						openPanel = 'none';
					}}
				>
					{preset.label}
				</button>
			{/each}
		</div>
	{/if}

	<!-- Font size step up -->
	<button
		type="button"
		class="rail-step"
		aria-label="Increase font size"
		onmousedown={keepFocus}
		onclick={() => stepSize(2)}
	>
		A<span class="step-sign">+</span>
	</button>

	<!-- Vertical drag/scroll font-size track -->
	<div
		class="size-track"
		bind:this={trackEl}
		role="slider"
		tabindex="0"
		aria-label="Drag vertically to change font size"
		aria-valuemin={MIN_SIZE}
		aria-valuemax={MAX_SIZE}
		aria-valuenow={sizeNum}
		onpointerdown={onTrackPointerDown}
		onpointermove={onTrackPointerMove}
		onpointerup={onTrackPointerUp}
		onpointercancel={onTrackPointerUp}
		onwheel={onTrackWheel}
	>
		<div class="track-line">
			<div class="track-fill" style="height: {Math.round(ratio * 100)}%;"></div>
		</div>
		<div class="track-thumb" style="bottom: calc({ratio * 100}% - 10px);">
			<span>{sizeNum}</span>
		</div>
	</div>

	<!-- Font size step down -->
	<button
		type="button"
		class="rail-step"
		aria-label="Decrease font size"
		onmousedown={keepFocus}
		onclick={() => stepSize(-2)}
	>
		A<span class="step-sign">−</span>
	</button>

	<div class="rail-sep"></div>

	<!-- Color button -->
	<button
		type="button"
		class="rail-btn"
		class:active={openPanel === 'color'}
		aria-label="Text color"
		title="Text color"
		onmousedown={keepFocus}
		onclick={() => (openPanel = openPanel === 'color' ? 'none' : 'color')}
	>
		<span class="color-dot" style="background: {currentColor};"></span>
	</button>

	<!-- Font type button -->
	<button
		type="button"
		class="rail-btn font-btn"
		class:active={openPanel === 'font'}
		aria-label="Font type"
		title="Font type"
		style="font-family: {currentFont};"
		onmousedown={keepFocus}
		onclick={() => (openPanel = openPanel === 'font' ? 'none' : 'font')}
	>
		Aa
	</button>
</aside>

<style>
	.rail-dismiss {
		display: none;
	}

	.mobile-style-rail {
		display: none;
	}

	@media (max-width: 768px) {
		.rail-dismiss {
			display: block;
			position: fixed;
			inset: 0;
			z-index: 85;
			background: transparent;
		}

		.mobile-style-rail {
			position: fixed;
			right: calc(6px + env(safe-area-inset-right, 0px));
			top: 50%;
			transform: translateY(-50%);
			z-index: 90;
			display: flex;
			flex-direction: column;
			align-items: center;
			gap: 5px;
			width: 40px;
			padding: 7px 4px;
			border-radius: 22px;
			background: rgba(26, 19, 13, 0.88);
			backdrop-filter: blur(12px);
			-webkit-backdrop-filter: blur(12px);
			border: 1px solid rgba(227, 168, 63, 0.32);
			box-shadow: 0 8px 24px rgba(0, 0, 0, 0.52);
			user-select: none;
			-webkit-user-select: none;
		}

		.mobile-style-rail.scrubbing {
			border-color: var(--accent-gold);
			box-shadow: 0 8px 28px rgba(227, 168, 63, 0.3);
		}

		.rail-step {
			width: 30px;
			height: 22px;
			display: flex;
			align-items: center;
			justify-content: center;
			border-radius: 8px;
			font-size: 0.68rem;
			font-weight: 700;
			color: var(--text-secondary);
			background: transparent;
			padding: 0;
		}

		.rail-step:active {
			color: var(--accent-gold);
			background: rgba(227, 168, 63, 0.14);
		}

		.step-sign {
			font-size: 0.6rem;
			margin-left: 1px;
			color: var(--accent-gold);
		}

		.size-track {
			position: relative;
			width: 32px;
			height: 112px;
			display: flex;
			align-items: center;
			justify-content: center;
			touch-action: none;
			cursor: ns-resize;
		}

		.track-line {
			position: relative;
			width: 4px;
			height: 100%;
			border-radius: 999px;
			background: rgba(244, 235, 221, 0.16);
			overflow: hidden;
		}

		.track-fill {
			position: absolute;
			left: 0;
			right: 0;
			bottom: 0;
			background: linear-gradient(to top, rgba(227, 168, 63, 0.45), var(--accent-gold));
			border-radius: 999px;
		}

		.track-thumb {
			position: absolute;
			left: 50%;
			transform: translateX(-50%);
			width: 24px;
			height: 20px;
			border-radius: 10px;
			background: var(--accent-gold);
			color: #241a10;
			font-size: 0.62rem;
			font-weight: 800;
			display: flex;
			align-items: center;
			justify-content: center;
			box-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
			pointer-events: none;
		}

		.size-bubble {
			position: absolute;
			right: 48px;
			top: 56px;
			padding: 5px 10px;
			border-radius: 10px;
			background: rgba(26, 19, 13, 0.96);
			border: 1px solid var(--accent-gold);
			color: var(--accent-gold);
			font-size: 0.85rem;
			font-weight: 800;
			white-space: nowrap;
			box-shadow: 0 6px 18px rgba(0, 0, 0, 0.55);
			pointer-events: none;
		}

		.rail-sep {
			width: 22px;
			height: 1px;
			background: rgba(244, 235, 221, 0.14);
			margin: 2px 0;
		}

		.rail-btn {
			width: 32px;
			height: 32px;
			border-radius: 50%;
			display: flex;
			align-items: center;
			justify-content: center;
			background: rgba(244, 235, 221, 0.06);
			border: 1px solid rgba(244, 235, 221, 0.14);
			color: var(--text-primary);
			transition:
				border-color 0.15s ease,
				background-color 0.15s ease;
		}

		.rail-btn.active {
			border-color: var(--accent-gold);
			background: rgba(227, 168, 63, 0.18);
		}

		.color-dot {
			width: 18px;
			height: 18px;
			border-radius: 50%;
			border: 2px solid rgba(255, 255, 255, 0.7);
			box-shadow: 0 0 8px rgba(0, 0, 0, 0.45);
		}

		.font-btn {
			font-size: 0.78rem;
			font-weight: 700;
		}

		.rail-popover {
			position: absolute;
			right: 48px;
			bottom: 4px;
			background: rgba(26, 19, 13, 0.96);
			backdrop-filter: blur(14px);
			-webkit-backdrop-filter: blur(14px);
			border: 1px solid rgba(227, 168, 63, 0.4);
			border-radius: 14px;
			box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65);
			padding: 8px;
		}

		.color-popover {
			display: grid;
			grid-template-columns: repeat(4, 28px);
			gap: 8px;
			align-items: center;
			justify-items: center;
		}

		.pop-swatch {
			width: 26px;
			height: 26px;
			border-radius: 50%;
			border: 2px solid rgba(255, 255, 255, 0.25);
		}

		.pop-swatch.active {
			border-color: #ffffff;
			transform: scale(1.12);
			box-shadow: 0 0 8px rgba(255, 255, 255, 0.5);
		}

		.pop-custom-color {
			position: relative;
			width: 26px;
			height: 26px;
			border-radius: 50%;
			border: 1.5px dashed var(--text-secondary);
			display: flex;
			align-items: center;
			justify-content: center;
			color: var(--text-secondary);
			font-size: 0.9rem;
			font-weight: 700;
			overflow: hidden;
			cursor: pointer;
		}

		.pop-custom-color input {
			position: absolute;
			inset: 0;
			opacity: 0;
			cursor: pointer;
		}

		.font-popover {
			display: flex;
			flex-direction: column;
			gap: 4px;
			min-width: 164px;
		}

		.pop-font-item {
			text-align: left;
			padding: 8px 10px;
			border-radius: 8px;
			font-size: 0.88rem;
			color: var(--text-primary);
			background: transparent;
			border: 1px solid transparent;
			white-space: nowrap;
		}

		.pop-font-item.active {
			background: rgba(227, 168, 63, 0.16);
			border-color: rgba(227, 168, 63, 0.5);
			color: var(--accent-gold);
		}
	}
</style>
