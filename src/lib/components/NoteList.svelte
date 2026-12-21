<script lang="ts">
	import { onMount } from 'svelte';
	import { isIos, isStandalone } from '../platform';
	import { notesStore } from '../stores/notes.svelte';
	import { foldersStore } from '../stores/folders.svelte';
	import { uiStore } from '../stores/ui.svelte';
	import NoteListItem from './NoteListItem.svelte';
	import ShareSheet from './ShareSheet.svelte';

	let query = $state('');
	let mounted = $state(false);
	let iosHintDismissed = $state(false);
	let shareFolderOpen = $state(false);

	onMount(() => {
		void notesStore.load();
		void foldersStore.load();
		try {
			iosHintDismissed = localStorage.getItem('notenest_ios_hint') === '1';
		} catch {
			iosHintDismissed = false;
		}
		mounted = true;
	});

	const showIosHint = $derived(mounted && !iosHintDismissed && isIos() && !isStandalone());

	function dismissIosHint() {
		iosHintDismissed = true;
		try {
			localStorage.setItem('notenest_ios_hint', '1');
		} catch {
			// ignore storage errors
		}
	}

	const filtered = $derived.by(() => {
		const folderId = foldersStore.activeFolderId;
		const inFolder =
			folderId === null
				? notesStore.notes
				: notesStore.notes.filter((note) => note.notebook_id === folderId);
		const q = query.trim().toLowerCase();
		if (!q) return inFolder;
		return inFolder.filter((note) => {
			if (note.title.toLowerCase().includes(q)) return true;
			const plain = note.body.replace(/<[^>]+>/g, ' ').toLowerCase();
			return plain.includes(q);
		});
	});

	const folderLabel = $derived(
		foldersStore.activeFolder ? foldersStore.activeFolder.name : 'All Notes'
	);

	async function createNote() {
		await notesStore.create(foldersStore.activeFolderId);
		void foldersStore.load();
	}
</script>

<section class="note-list">
	<header class="note-list-header">
		<div class="title-wrap">
			<select
				class="folder-picker"
				aria-label="Filter notes by folder"
				value={foldersStore.activeFolderId ?? ''}
				onchange={(e) =>
					foldersStore.select(e.currentTarget.value === '' ? null : Number(e.currentTarget.value))}
			>
				<option value="">All Notes</option>
				{#each foldersStore.folders as folder (folder.id)}
					<option value={folder.id}>
						{folder.name}{folder.is_shared ? ' (shared)' : ''}
					</option>
				{/each}
			</select>
			{#if filtered.length > 0}
				<span class="note-count">{filtered.length}</span>
			{/if}
		</div>
		<div class="header-actions">
			{#if foldersStore.activeFolder && !foldersStore.activeFolder.is_shared}
				<button
					class="icon-btn share-project-btn"
					type="button"
					onclick={() => (shareFolderOpen = true)}
					aria-label="Share project with email"
					title="Share project with another email"
				>
					<svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5">
						<circle cx="13.2" cy="4.4" r="2.1" />
						<circle cx="4.8" cy="9" r="2.1" />
						<circle cx="13.2" cy="13.6" r="2.1" />
						<line x1="6.7" y1="8" x2="11.3" y2="5.6" />
						<line x1="6.7" y1="10" x2="11.3" y2="12.4" />
					</svg>
				</button>
			{/if}
			<button
				class="icon-btn"
				type="button"
				onclick={() => {
					void notesStore.load();
					void foldersStore.load();
				}}
				disabled={notesStore.loading}
				aria-label="Refresh notes"
				title="Refresh notes"
			>
				<svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5">
					<path d="M14.5 8.2a5.8 5.8 0 1 1-1.6-4" />
					<path d="M14.8 2.8v4h-4" />
				</svg>
			</button>
			{#if !foldersStore.activeFolder || foldersStore.activeFolder.can_edit !== false}
				<button class="new-note-btn" type="button" onclick={createNote} aria-label="New note">
					<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8">
						<line x1="8" y1="3" x2="8" y2="13" />
						<line x1="3" y1="8" x2="13" y2="8" />
					</svg>
				</button>
			{/if}
		</div>
	</header>

	{#if shareFolderOpen && foldersStore.activeFolder && !foldersStore.activeFolder.is_shared}
		<ShareSheet
			kind="folder"
			targetId={foldersStore.activeFolder.id}
			title={foldersStore.activeFolder.name}
			onclose={() => (shareFolderOpen = false)}
		/>
	{/if}

	<div class="search-wrap">
		<svg class="search-icon" width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5">
			<circle cx="8" cy="8" r="5" />
			<line x1="11.6" y1="11.6" x2="15" y2="15" />
		</svg>
		<input
			class="search-input"
			type="search"
			placeholder="Search notes…"
			bind:value={query}
			aria-label="Search notes"
		/>
		{#if query}
			<button class="search-clear" type="button" onclick={() => (query = '')} aria-label="Clear search">
				✕
			</button>
		{/if}
	</div>

	{#if showIosHint}
		<div class="banner ios-hint">
			<button type="button" class="ios-hint-main" onclick={() => uiStore.openInstall()}>
				Install on iPhone: tap <strong>Share</strong>, then
				<strong>Add to Home Screen</strong>
				<span class="ios-arrow" aria-hidden="true">›</span>
			</button>
			<button
				type="button"
				class="banner-close"
				onclick={dismissIosHint}
				aria-label="Dismiss install tip"
			>
				✕
			</button>
		</div>
	{/if}

	{#if foldersStore.activeFolder?.is_shared}
		<p class="banner shared-banner">
			Shared project by <strong>{foldersStore.activeFolder.owner_email}</strong>
			({foldersStore.activeFolder.can_edit === false ? 'View only' : 'Can edit & add plans'})
		</p>
	{/if}

	{#if notesStore.needsSignIn}
		<p class="banner">Sign in to sync your notes.</p>
	{:else if notesStore.offline}
		<p class="banner">Offline — showing saved notes. Changes will sync later.</p>
	{:else if notesStore.lastError}
		<p class="banner error">{notesStore.lastError}</p>
	{/if}

	<div class="cards">
		{#if notesStore.loading && notesStore.notes.length === 0}
			<p class="empty-state">Loading…</p>
		{:else if filtered.length === 0}
			<p class="empty-state">
				{query
					? 'No notes match your search.'
					: folderLabel === 'All Notes'
						? 'No notes yet — tap + to create one.'
						: `No notes in “${folderLabel}” yet — tap + to add one.`}
			</p>
		{:else}
			{#each filtered as note (note.id)}
				<NoteListItem
					{note}
					active={note.id === notesStore.activeNoteId}
					onselect={() => notesStore.select(note.id)}
				/>
			{/each}
		{/if}
	</div>
</section>

<style>
	.note-list {
		background: var(--bg-panel);
		border-right: 1px solid var(--border-subtle);
		display: flex;
		flex-direction: column;
		overflow: hidden;
		height: 100%;
	}

	.note-list-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 16px 14px 10px;
	}

	.title-wrap {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}

	.folder-picker {
		font-weight: 700;
		font-size: 1rem;
		color: var(--text-primary);
		background: transparent;
		border: none;
		max-width: 165px;
		text-overflow: ellipsis;
		cursor: pointer;
	}

	.folder-picker:focus {
		outline: none;
		color: var(--accent-gold);
	}

	.note-count {
		font-size: 0.7rem;
		font-weight: 700;
		color: var(--text-secondary);
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		border-radius: 999px;
		padding: 1px 7px;
	}

	.header-actions {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-shrink: 0;
	}

	.icon-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 30px;
		height: 30px;
		border-radius: 8px;
		color: var(--text-secondary);
		border: 1px solid var(--border-subtle);
		background: var(--bg-card);
	}

	.icon-btn:hover:not(:disabled) {
		color: var(--accent-gold);
		border-color: var(--accent-gold);
	}

	.icon-btn:disabled {
		opacity: 0.5;
	}

	.new-note-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 30px;
		height: 30px;
		border-radius: 8px;
		background: var(--accent-gold);
		color: #241a10;
	}

	.new-note-btn:hover {
		background: var(--accent-gold-deep);
	}

	.search-wrap {
		position: relative;
		display: flex;
		align-items: center;
		margin: 0 14px 10px;
		padding: 0 10px;
		height: 36px;
		border-radius: 10px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
	}

	.search-wrap:focus-within {
		border-color: var(--accent-gold);
	}

	.search-icon {
		color: var(--text-secondary);
		flex-shrink: 0;
	}

	.search-input {
		flex: 1;
		min-width: 0;
		padding: 0 8px;
		font-size: 0.88rem;
		color: var(--text-primary);
		background: transparent;
	}

	.search-input::placeholder {
		color: var(--text-secondary);
		opacity: 0.7;
	}

	.search-input::-webkit-search-cancel-button {
		display: none;
	}

	.search-clear {
		color: var(--text-secondary);
		font-size: 0.75rem;
		padding: 4px;
	}

	.banner {
		margin: 0 14px 8px;
		padding: 8px 10px;
		border-radius: 8px;
		font-size: 0.75rem;
		line-height: 1.35;
		color: var(--text-secondary);
		background: rgba(227, 168, 63, 0.1);
		border: 1px solid rgba(227, 168, 63, 0.28);
	}

	.banner.error {
		color: #ff9b9b;
		background: rgba(225, 126, 126, 0.1);
		border-color: rgba(225, 126, 126, 0.35);
	}

	.ios-hint {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.ios-hint strong {
		color: var(--text-primary);
		font-weight: 700;
	}

	.ios-hint-main {
		flex: 1;
		min-width: 0;
		padding: 0;
		text-align: left;
		font-size: inherit;
		line-height: inherit;
		color: inherit;
	}

	.ios-arrow {
		margin-left: 4px;
		color: var(--accent-gold);
		font-weight: 700;
	}

	.banner-close {
		flex-shrink: 0;
		padding: 2px 5px;
		font-size: 0.8rem;
		color: var(--text-secondary);
	}

	.cards {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 4px 14px 14px;
		-webkit-overflow-scrolling: touch;
	}

	.empty-state {
		color: var(--text-secondary);
		font-size: 0.85rem;
		text-align: center;
		margin-top: 40px;
		line-height: 1.5;
	}

	@media (max-width: 768px) {
		.note-list {
			border-right: none;
		}

		.note-list-header {
			padding-top: 12px;
		}

		.search-input {
			font-size: 16px;
		}
	}
</style>
