<script lang="ts">
	let { label, color = '#e3a83f' }: { label: string; color?: string } = $props();
</script>

<span class="tag-pill" style="--pill-color: {color}">{label}</span>

<style>
	.tag-pill {
		display: inline-flex;
		align-items: center;
		padding: 2px 10px;
		border-radius: 999px;
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--pill-color);
		background: color-mix(in srgb, var(--pill-color) 18%, transparent);
		border: 1px solid color-mix(in srgb, var(--pill-color) 40%, transparent);
	}
</style>
