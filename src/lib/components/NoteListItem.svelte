<script lang="ts">
	import type { Note } from '../types';
	import { formatTimestamp } from '../format';

	const GLOW_COLORS = [
		{ name: 'Green', hex: '#34c759', rgb: '52, 199, 89' },
		{ name: 'Pink', hex: '#ff2d55', rgb: '255, 45, 85' },
		{ name: 'Gold', hex: '#ffcc00', rgb: '255, 204, 0' },
		{ name: 'Cyan', hex: '#00c7ff', rgb: '0, 199, 255' },
		{ name: 'Violet', hex: '#b48ee0', rgb: '180, 142, 224' }
	];

	let { note, active, onselect }: { note: Note; active: boolean; onselect: () => void } =
		$props();

	function loadColorIndex(id: number): number {
		try {
			const raw = localStorage.getItem(`notenest_glow_${id}`);
			if (raw !== null) {
				const idx = parseInt(raw, 10);
				if (Number.isFinite(idx) && idx >= 0 && idx < GLOW_COLORS.length) {
					return idx;
				}
			}
		} catch {
			// ignore storage errors
		}
		return Math.abs(id) % GLOW_COLORS.length;
	}

	let colorIdx = $state(0);

	$effect(() => {
		colorIdx = loadColorIndex(note.id);
	});

	function cycleGlowColor(e: MouseEvent) {
		e.stopPropagation();
		colorIdx = (colorIdx + 1) % GLOW_COLORS.length;
		try {
			localStorage.setItem(`notenest_glow_${note.id}`, String(colorIdx));
		} catch {
			// ignore storage errors
		}
	}

	const glow = $derived(GLOW_COLORS[colorIdx]);
	const preview = $derived.by(() => {
		const plain = note.body
			.replace(/<br\s*\/?>/gi, '\n')
			.replace(/<\/(div|p|li|h[1-6]|section)>/gi, '\n')
			.replace(/<[^>]+>/g, '');
		return plain.split('\n').find((line) => line.trim().length > 0)?.trim() ?? '';
	});
</script>

<div
	class="note-card"
	class:active
	style="--glow-hex: {glow.hex}; --glow-rgb: {glow.rgb};"
	role="button"
	tabindex="0"
	onclick={onselect}
	onkeydown={(e) => {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			onselect();
		}
	}}
>
	<div class="note-card-top">
		<div class="note-card-title">{note.title || 'Untitled'}</div>
		<button
			type="button"
			class="glow-dot"
			style="background: {glow.hex}; box-shadow: 0 0 10px rgba({glow.rgb}, 0.9);"
			title="Glow color: {glow.name} (click to change)"
			aria-label="Change highlight glow color"
			onclick={cycleGlowColor}
		></button>
	</div>
	{#if note.is_shared}
		<div class="shared-line" title="Shared with you">
			<svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6">
				<circle cx="6" cy="5" r="2.4" />
				<path d="M2 13c0-2.2 1.8-3.6 4-3.6s4 1.4 4 3.6" />
				<path d="M11 4.2a2.2 2.2 0 0 1 0 4.2" />
				<path d="M12.5 13c0-1.6-.6-2.7-1.6-3.4" />
			</svg>
			Shared by {note.owner_email ?? 'another account'}
		</div>
	{/if}
	{#if preview}
		<div class="note-card-preview">{preview}</div>
	{/if}
	<div class="note-card-time">{formatTimestamp(note.updated_at)}</div>
</div>

<style>
	.note-card {
		position: relative;
		display: block;
		width: 100%;
		text-align: left;
		background: color-mix(in srgb, var(--bg-card) 94%, var(--glow-hex) 6%);
		border: 1.5px solid rgba(var(--glow-rgb), 0.58);
		border-radius: var(--radius-card);
		padding: 12px 14px;
		margin-bottom: 10px;
		cursor: pointer;
		box-shadow:
			0 0 12px rgba(var(--glow-rgb), 0.22),
			inset 0 0 8px rgba(var(--glow-rgb), 0.08);
		transition:
			transform 0.16s ease,
			border-color 0.18s ease,
			box-shadow 0.2s ease,
			background-color 0.16s ease;
	}

	.note-card:hover {
		background: color-mix(in srgb, var(--bg-card-hover) 90%, var(--glow-hex) 10%);
		border-color: rgba(var(--glow-rgb), 0.85);
		box-shadow:
			0 0 18px rgba(var(--glow-rgb), 0.38),
			inset 0 0 12px rgba(var(--glow-rgb), 0.12);
		transform: translateY(-1px);
	}

	.note-card.active {
		background: color-mix(in srgb, var(--bg-card-hover) 84%, var(--glow-hex) 16%);
		border-color: var(--glow-hex);
		box-shadow:
			0 0 24px rgba(var(--glow-rgb), 0.55),
			0 0 8px rgba(var(--glow-rgb), 0.4),
			inset 0 0 14px rgba(var(--glow-rgb), 0.18);
	}

	.note-card-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.note-card-title {
		font-weight: 600;
		font-size: 0.92rem;
		color: var(--text-primary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		min-width: 0;
	}

	.glow-dot {
		flex-shrink: 0;
		width: 11px;
		height: 11px;
		border-radius: 50%;
		opacity: 0.9;
		transition:
			opacity 0.15s ease,
			transform 0.15s ease;
	}

	.glow-dot:hover {
		opacity: 1;
		transform: scale(1.3);
	}

	.note-card-preview {
		font-size: 0.8rem;
		color: var(--text-secondary);
		margin-top: 4px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.shared-line {
		display: flex;
		align-items: center;
		gap: 4px;
		margin-top: 5px;
		font-size: 0.66rem;
		font-weight: 600;
		color: #8fd3ff;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.shared-line svg {
		flex-shrink: 0;
		opacity: 0.9;
	}

	.note-card-time {
		font-size: 0.72rem;
		color: var(--text-secondary);
		opacity: 0.7;
		margin-top: 8px;
	}
</style>
