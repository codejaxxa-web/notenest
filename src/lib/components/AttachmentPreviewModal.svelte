<script lang="ts">
	import { apiAttachmentBytes } from '../api';
	import type { Attachment } from '../types';

	let {
		attachment,
		onclose
	}: {
		attachment: Attachment;
		onclose: () => void;
	} = $props();

	let htmlShowSource = $state(false);

	// Attachment bytes live in R2 now, so they are fetched with the auth token
	// rather than decoded from the row. Rows written before the move still
	// carry base64 inline, and apiAttachmentBytes handles either.
	let blobUrl = $state('');
	let htmlSource = $state('');
	let loadError = $state('');
	let loading = $state(true);

	$effect(() => {
		const att = attachment;
		let cancelled = false;
		let created = '';

		blobUrl = '';
		htmlSource = '';
		loadError = '';
		loading = true;

		(async () => {
			try {
				const buf = await apiAttachmentBytes(att);
				if (cancelled) return;
				created = URL.createObjectURL(new Blob([buf], { type: att.mime_type }));
				blobUrl = created;
				if (att.kind === 'html') htmlSource = new TextDecoder().decode(buf);
			} catch (err) {
				if (!cancelled) loadError = (err as Error)?.message || 'Could not load this attachment.';
			} finally {
				if (!cancelled) loading = false;
			}
		})();

		// Revoking matters here: a preview can hold several MB, and without this
		// the browser keeps them until the tab closes.
		return () => {
			cancelled = true;
			if (created) URL.revokeObjectURL(created);
		};
	});

	function downloadAttachment() {
		const a = document.createElement('a');
		a.href = blobUrl;
		a.download = attachment.filename;
		a.click();
	}
</script>

<div
	class="modal-backdrop"
	role="dialog"
	aria-modal="true"
	aria-label="Preview {attachment.filename}"
	tabindex="-1"
	onclick={onclose}
	onkeydown={(e) => {
		if (e.key === 'Escape') onclose();
	}}
>
	<div class="modal-card" onclick={(e) => e.stopPropagation()}>
		<header class="modal-header">
			<div class="modal-title-wrap">
				<span class="kind-badge {attachment.kind}">{attachment.kind.toUpperCase()}</span>
				<span class="modal-filename">{attachment.filename}</span>
			</div>
			<div class="modal-actions">
				{#if attachment.kind === 'html'}
					<button
						type="button"
						class="modal-btn"
						onclick={() => (htmlShowSource = !htmlShowSource)}
					>
						{htmlShowSource ? 'Preview' : 'View Source'}
					</button>
				{/if}
				<button type="button" class="modal-btn" onclick={downloadAttachment}>Download</button>
				<button type="button" class="modal-close" onclick={onclose} aria-label="Close preview">
					✕
				</button>
			</div>
		</header>

		<div class="modal-body">
			{#if loadError}
				<p class="preview-state">{loadError}</p>
			{:else if loading}
				<p class="preview-state">Loading…</p>
			{:else if attachment.kind === 'image'}
				<img src={blobUrl} alt={attachment.filename} class="preview-img" />
			{:else if attachment.kind === 'pdf'}
				<iframe src={blobUrl} title={attachment.filename} class="preview-frame"></iframe>
			{:else if attachment.kind === 'html'}
				{#if htmlShowSource}
					<pre class="html-source">{htmlSource}</pre>
				{:else}
					<iframe
						srcdoc={htmlSource}
						sandbox="allow-scripts"
						title={attachment.filename}
						class="preview-frame html-frame"
					></iframe>
				{/if}
			{/if}
		</div>
	</div>
</div>

<style>
	.modal-backdrop {
		position: fixed;
		inset: 0;
		background: rgba(10, 7, 4, 0.8);
		backdrop-filter: blur(4px);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 1000;
		padding: 28px;
	}

	.modal-card {
		width: min(980px, 100%);
		height: min(82vh, 760px);
		background: var(--bg-panel);
		border: 1px solid rgba(227, 168, 63, 0.35);
		box-shadow: 0 0 36px rgba(0, 0, 0, 0.65);
		border-radius: 14px;
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}

	.modal-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 12px 16px;
		background: var(--bg-sidebar);
		border-bottom: 1px solid var(--border-subtle);
	}

	.modal-title-wrap {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}

	.kind-badge {
		font-size: 0.68rem;
		font-weight: 700;
		padding: 2px 7px;
		border-radius: 5px;
		letter-spacing: 0.04em;
	}

	.kind-badge.image {
		background: rgba(95, 180, 162, 0.2);
		color: #5fb4a2;
	}

	.kind-badge.pdf {
		background: rgba(225, 126, 126, 0.2);
		color: #e17e7e;
	}

	.kind-badge.html {
		background: rgba(126, 166, 225, 0.2);
		color: #7ea6e1;
	}

	.modal-filename {
		font-size: 0.9rem;
		font-weight: 600;
		color: var(--text-primary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.modal-actions {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-shrink: 0;
	}

	.modal-btn {
		padding: 6px 11px;
		border-radius: 7px;
		font-size: 0.8rem;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		color: var(--text-primary);
	}

	.modal-btn:hover {
		border-color: var(--accent-gold);
		color: var(--accent-gold);
	}

	.modal-close {
		width: 30px;
		height: 30px;
		border-radius: 7px;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--text-secondary);
		font-size: 0.95rem;
	}

	.modal-close:hover {
		background: var(--bg-card-hover);
		color: var(--text-primary);
	}

	.modal-body {
		flex: 1;
		min-height: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 12px;
		background: #120d08;
	}

	.preview-img {
		max-width: 100%;
		max-height: 100%;
		object-fit: contain;
		border-radius: 8px;
	}

	.preview-frame {
		width: 100%;
		height: 100%;
		border: none;
		border-radius: 8px;
		background: #ffffff;
	}

	.preview-state {
		margin: auto;
		padding: 32px;
		color: var(--text-secondary, #b6a892);
		font-size: 0.9rem;
		text-align: center;
	}

	.html-source {
		width: 100%;
		height: 100%;
		margin: 0;
		padding: 16px;
		overflow: auto;
		background: #1a140e;
		color: #e6dac8;
		font-family: Consolas, monospace;
		font-size: 0.82rem;
		line-height: 1.5;
		border-radius: 8px;
		white-space: pre-wrap;
	}
</style>
