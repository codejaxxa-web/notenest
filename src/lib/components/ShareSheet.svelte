<script lang="ts">
	import { onMount } from 'svelte';
	import { foldersStore } from '../stores/folders.svelte';
	import type { Share, ShareKind, ShareRole } from '../types';

	let {
		kind,
		targetId,
		title,
		onclose
	}: { kind: ShareKind; targetId: number; title: string; onclose: () => void } = $props();

	let shares = $state<Share[]>([]);
	let email = $state('');
	let role = $state<ShareRole>('editor');
	let busy = $state(false);
	let loading = $state(true);
	let error = $state('');
	let notice = $state('');

	const kindLabel = $derived(kind === 'folder' ? 'project' : 'note');

	onMount(async () => {
		shares = await foldersStore.sharesFor(kind, targetId);
		loading = false;
	});

	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return {
			destroy() {
				node.remove();
			}
		};
	}

	async function addPerson(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		notice = '';
		const clean = email.trim().toLowerCase();
		if (!clean.includes('@')) {
			error = 'Enter a valid email address.';
			return;
		}
		busy = true;
		try {
			const share = await foldersStore.share(kind, targetId, clean, role);
			shares = [share, ...shares.filter((s) => s.id !== share.id)];
			email = '';
			notice =
				role === 'editor'
					? `${clean} can now view and edit this ${kindLabel}.`
					: `${clean} can now view this ${kindLabel}.`;
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			busy = false;
		}
	}

	async function toggleRole(share: Share) {
		error = '';
		notice = '';
		busy = true;
		const nextRole: ShareRole = share.role === 'editor' ? 'viewer' : 'editor';
		try {
			const updated = await foldersStore.share(kind, targetId, share.email, nextRole);
			shares = shares.map((s) => (s.id === share.id ? updated : s));
			notice = `${share.email} set to ${nextRole === 'editor' ? 'Can edit' : 'View only'}.`;
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			busy = false;
		}
	}

	async function removePerson(id: number) {
		error = '';
		notice = '';
		busy = true;
		try {
			await foldersStore.unshare(id);
			shares = shares.filter((s) => s.id !== id);
			notice = 'Access removed.';
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			busy = false;
		}
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="share-backdrop"
	use:portal
	onclick={onclose}
	onkeydown={(e) => {
		if (e.key === 'Escape') onclose();
	}}
	role="presentation"
>
	<div class="share-sheet" role="dialog" aria-modal="true" aria-labelledby="share-title" onclick={(e) => e.stopPropagation()}>
		<header class="share-head">
			<div>
				<h2 id="share-title">Share {kindLabel}</h2>
				<p class="share-sub">{title || 'Untitled'}</p>
			</div>
			<button type="button" class="share-close" onclick={onclose} aria-label="Close">✕</button>
		</header>

		<form class="share-form" onsubmit={addPerson}>
			<label class="share-label" for="share-email">Teammate email address</label>
			<div class="share-row">
				<input
					id="share-email"
					class="share-input"
					type="email"
					inputmode="email"
					autocomplete="email"
					placeholder="teammate@example.com"
					bind:value={email}
					disabled={busy}
				/>
				<select
					class="share-role-select"
					aria-label="Permission level"
					bind:value={role}
					disabled={busy}
				>
					<option value="editor">Can edit</option>
					<option value="viewer">View only</option>
				</select>
				<button type="submit" class="share-btn" disabled={busy}>
					{busy ? '…' : 'Share'}
				</button>
			</div>
		</form>

		{#if error}<p class="share-error">{error}</p>{/if}
		{#if notice}<p class="share-notice">{notice}</p>{/if}

		<div class="share-list-wrap">
			<h3>People with access</h3>
			{#if loading}
				<p class="share-empty">Loading…</p>
			{:else if shares.length === 0}
				<p class="share-empty">Only you can open this {kindLabel}.</p>
			{:else}
				<ul class="share-list">
					{#each shares as share (share.id)}
						<li class="share-person">
							<span class="share-avatar" aria-hidden="true">{share.email.slice(0, 1).toUpperCase()}</span>
							<span class="share-person-email">{share.email}</span>
							<button
								type="button"
								class="share-role-pill"
								class:editor={share.role === 'editor'}
								onclick={() => toggleRole(share)}
								disabled={busy}
								title="Click to switch between Can edit and View only"
							>
								{share.role === 'editor' ? 'Can edit' : 'View only'}
							</button>
							<button
								type="button"
								class="share-remove"
								onclick={() => removePerson(share.id)}
								disabled={busy}
								aria-label="Remove access for {share.email}"
							>
								Remove
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</div>

		<p class="share-foot">
			{#if kind === 'folder'}
				Teammates with <strong>Can edit</strong> can open, edit, and add new plan notes inside this
				project. If they don't have a NoteNest account yet, access activates as soon as they
				register with that email.
			{:else}
				They need a NoteNest account with that email. If they don't have one yet, the share
				activates as soon as they register with it.
			{/if}
		</p>
	</div>
</div>

<style>
	.share-backdrop {
		position: fixed;
		inset: 0;
		z-index: 1200;
		background: rgba(10, 7, 4, 0.8);
		backdrop-filter: blur(4px);
		display: flex;
		align-items: flex-end;
		justify-content: center;
		padding: 16px;
		padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px));
	}

	.share-sheet {
		width: min(460px, 100%);
		max-height: calc(100dvh - 32px);
		overflow-y: auto;
		background: var(--bg-panel);
		border: 1px solid rgba(227, 168, 63, 0.35);
		border-radius: 16px;
		box-shadow: 0 16px 48px rgba(0, 0, 0, 0.7);
		padding: 18px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.share-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 10px;
	}

	.share-head h2 {
		margin: 0;
		font-size: 1.05rem;
		color: var(--text-primary);
	}

	.share-sub {
		margin: 3px 0 0;
		font-size: 0.78rem;
		color: var(--text-secondary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 300px;
	}

	.share-close {
		padding: 4px 8px;
		font-size: 0.9rem;
		color: var(--text-secondary);
		border-radius: 8px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		flex-shrink: 0;
	}

	.share-form {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.share-label {
		font-size: 0.72rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--text-secondary);
	}

	.share-row {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}

	.share-input {
		flex: 1;
		min-width: 150px;
		height: 40px;
		padding: 0 12px;
		border-radius: 10px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		color: var(--text-primary);
		font-size: 0.88rem;
	}

	.share-input:focus {
		outline: none;
		border-color: var(--accent-gold);
	}

	.share-role-select {
		height: 40px;
		padding: 0 10px;
		border-radius: 10px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		color: var(--text-primary);
		font-size: 0.8rem;
		cursor: pointer;
	}

	.share-role-select:focus {
		outline: none;
		border-color: var(--accent-gold);
	}

	.share-btn {
		height: 40px;
		padding: 0 16px;
		border-radius: 10px;
		background: var(--accent-gold);
		color: #241a10;
		font-weight: 700;
		font-size: 0.85rem;
		flex-shrink: 0;
	}

	.share-btn:disabled {
		opacity: 0.6;
	}

	.share-error,
	.share-notice {
		margin: 0;
		font-size: 0.78rem;
		line-height: 1.4;
		border-radius: 8px;
		padding: 8px 10px;
	}

	.share-error {
		color: #ffb3b3;
		background: rgba(255, 92, 119, 0.12);
		border: 1px solid rgba(255, 92, 119, 0.4);
	}

	.share-notice {
		color: #a8e6b6;
		background: rgba(52, 199, 89, 0.12);
		border: 1px solid rgba(52, 199, 89, 0.4);
	}

	.share-list-wrap h3 {
		margin: 0 0 8px;
		font-size: 0.72rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--text-secondary);
	}

	.share-empty {
		margin: 0;
		font-size: 0.8rem;
		color: var(--text-secondary);
		opacity: 0.8;
	}

	.share-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.share-person {
		display: flex;
		align-items: center;
		gap: 10px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		border-radius: 10px;
		padding: 8px 10px;
	}

	.share-avatar {
		width: 26px;
		height: 26px;
		border-radius: 50%;
		display: flex;
		align-items: center;
		justify-content: center;
		background: rgba(227, 168, 63, 0.18);
		color: var(--accent-gold);
		font-size: 0.78rem;
		font-weight: 700;
		flex-shrink: 0;
	}

	.share-person-email {
		flex: 1;
		min-width: 0;
		font-size: 0.82rem;
		color: var(--text-primary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.share-role-pill {
		font-size: 0.7rem;
		font-weight: 600;
		color: #8fd3ff;
		background: rgba(0, 199, 255, 0.1);
		border: 1px solid rgba(0, 199, 255, 0.32);
		border-radius: 7px;
		padding: 4px 8px;
		flex-shrink: 0;
	}

	.share-role-pill.editor {
		color: #a8e6b6;
		background: rgba(52, 199, 89, 0.12);
		border-color: rgba(52, 199, 89, 0.35);
	}

	.share-remove {
		font-size: 0.72rem;
		color: #ffb3b3;
		background: rgba(255, 92, 119, 0.1);
		border: 1px solid rgba(255, 92, 119, 0.35);
		border-radius: 7px;
		padding: 4px 8px;
		flex-shrink: 0;
	}

	.share-foot {
		margin: 0;
		font-size: 0.72rem;
		line-height: 1.45;
		color: var(--text-secondary);
		opacity: 0.75;
	}

	@media (min-width: 769px) {
		.share-backdrop {
			align-items: center;
		}
	}
</style>
