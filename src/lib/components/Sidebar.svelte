<script lang="ts">
	import {
		cloudAuth,
		getCloudConfig,
		isTauriEnv
	} from '../api';
	import { isIos, isStandalone } from '../platform';
	import { notesStore } from '../stores/notes.svelte';
	import { foldersStore } from '../stores/folders.svelte';
	import { uiStore } from '../stores/ui.svelte';
	import ShareSheet from './ShareSheet.svelte';

	let { onclose }: { onclose?: () => void } = $props();

	const FOLDER_COLORS = ['#e3a83f', '#34c759', '#00c7ff', '#ff2d55', '#b48ee0', '#e17e7e'];

	let cloudEmail = $state<string | null>(null);
	let showAuthModal = $state(false);
	let authMode = $state<'login' | 'register'>('login');
	let emailInput = $state('');
	let passwordInput = $state('');
	let workerUrlInput = $state('');
	let authError = $state('');
	let authLoading = $state(false);
	let installPrompt = $state<any>(null);
	let installed = $state(false);
	let isApple = $state(false);
	let folderMenuId = $state<number | null>(null);
	let newFolderOpen = $state(false);
	let newFolderName = $state('');
	let renameId = $state<number | null>(null);
	let renameName = $state('');
	let folderBusy = $state(false);
	let folderError = $state('');
	let shareTarget = $state<{ kind: 'folder' | 'note'; id: number; title: string } | null>(null);

	// The sidebar becomes a transformed off-canvas drawer on mobile, and a
	// transform makes it the containing block for position:fixed children.
	// Move the auth modal to <body> so it always covers the whole viewport.
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return {
			destroy() {
				node.remove();
			}
		};
	}

	$effect(() => {
		if (typeof window === 'undefined') return;
		installed = isStandalone();
		isApple = isIos();

		const onPrompt = (event: Event) => {
			event.preventDefault();
			installPrompt = event;
		};
		const onInstalled = () => {
			installed = true;
			installPrompt = null;
		};
		window.addEventListener('beforeinstallprompt', onPrompt);
		window.addEventListener('appinstalled', onInstalled);
		return () => {
			window.removeEventListener('beforeinstallprompt', onPrompt);
			window.removeEventListener('appinstalled', onInstalled);
		};
	});

	$effect(() => {
		const cfg = getCloudConfig();
		cloudEmail = cfg.email;
		workerUrlInput = cfg.url;
	});

	// Folders live in the cloud account; load them once signed in.
	$effect(() => {
		if (cloudEmail) void foldersStore.load();
	});

	async function installApp() {
		const prompt = installPrompt;
		if (!prompt) {
			uiStore.openInstall();
			return;
		}
		await prompt.prompt();
		try {
			await prompt.userChoice;
		} finally {
			installPrompt = null;
		}
	}

	function handleInstall() {
		// Chrome/Edge fire beforeinstallprompt; Safari (and anything else)
		// does not, so show the step-by-step sheet instead of doing nothing.
		void installApp();
	}

	async function handleAuthSubmit(e: SubmitEvent) {
		e.preventDefault();
		authError = '';
		const targetUrl = workerUrlInput.trim() || (!isTauriEnv() ? window.location.origin : '');
		if (!targetUrl) {
			authError = 'Enter your Cloudflare Worker URL first';
			return;
		}
		authLoading = true;
		try {
			const res = await cloudAuth(authMode, emailInput, passwordInput, targetUrl);
			cloudEmail = res.user.email;
			showAuthModal = false;
			passwordInput = '';
			await notesStore.load();
			onclose?.();
		} catch (err: any) {
			authError = err?.message || 'Authentication failed';
		} finally {
			authLoading = false;
		}
	}

	async function handleLogout() {
		notesStore.reset();
		cloudEmail = null;
		foldersStore.select(null);
		foldersStore.folders = [];
		await notesStore.load();
		onclose?.();
	}

	function selectFolder(id: number | null) {
		foldersStore.select(id);
		folderMenuId = null;
		onclose?.();
	}

	async function createFolder(e: SubmitEvent) {
		e.preventDefault();
		const clean = newFolderName.trim();
		if (!clean || folderBusy) return;
		folderBusy = true;
		folderError = '';
		const color = FOLDER_COLORS[foldersStore.folders.length % FOLDER_COLORS.length];
		const folder = await foldersStore.create(clean, color);
		folderBusy = false;
		if (folder) {
			newFolderName = '';
			newFolderOpen = false;
			foldersStore.select(folder.id);
			onclose?.();
		} else {
			folderError = foldersStore.error ?? 'Could not create the folder.';
		}
	}

	async function saveRename(e: SubmitEvent, id: number, color: string) {
		e.preventDefault();
		const clean = renameName.trim();
		if (!clean) return;
		folderBusy = true;
		folderError = '';
		const ok = await foldersStore.rename(id, clean, color);
		folderBusy = false;
		if (ok) {
			renameId = null;
			renameName = '';
			folderMenuId = null;
		} else {
			folderError = foldersStore.error ?? 'Could not rename the folder.';
		}
	}

	async function deleteFolder(id: number, name: string) {
		const ok = confirm(`Delete the folder “${name}”?\n\nIts notes are kept — they just move out of the folder.`);
		if (!ok) return;
		folderBusy = true;
		folderError = '';
		const removed = await foldersStore.remove(id);
		folderBusy = false;
		folderMenuId = null;
		if (removed) {
			// Notebook ids changed on the server; refresh the note list too.
			await notesStore.load();
		} else {
			folderError = foldersStore.error ?? 'Could not delete the folder.';
		}
	}

	function openFolderShare(id: number, title: string) {
		folderMenuId = null;
		shareTarget = { kind: 'folder', id, title };
	}
</script>

<aside class="sidebar">
	<div class="brand">
		<img src="/logo.png" alt="NoteNest" class="brand-logo" />
		<span class="brand-name">NoteNest</span>
	</div>

	<nav class="nav">
		<button
			type="button"
			class="nav-item"
			class:active={foldersStore.activeFolderId === null}
			onclick={() => selectFolder(null)}
		>
			<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
				<rect x="4" y="3" width="12" height="14" rx="1.5" />
				<line x1="7" y1="7" x2="13" y2="7" />
				<line x1="7" y1="10" x2="13" y2="10" />
				<line x1="7" y1="13" x2="11" y2="13" />
			</svg>
			Notes
		</button>
		<button type="button" class="nav-item disabled" disabled>
			<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
				<path d="M3 10 L10 3 H16 V9 L9 16 Z" />
				<circle cx="13" cy="6" r="1" fill="currentColor" stroke="none" />
			</svg>
			Tags
		</button>
		<button type="button" class="nav-item disabled" disabled>
			<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
				<rect x="3" y="4" width="14" height="4" rx="1" />
				<rect x="4.5" y="8" width="11" height="8" rx="1" />
				<line x1="8" y1="11" x2="12" y2="11" />
			</svg>
			Archive
		</button>
		<button type="button" class="nav-item disabled" disabled>
			<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
				<path d="M4 6 H16" />
				<path d="M7 6 V4.5 A1 1 0 0 1 8 3.5 H12 A1 1 0 0 1 13 4.5 V6" />
				<path d="M6 6 L6.7 16 A1 1 0 0 0 7.7 17 H12.3 A1 1 0 0 0 13.3 16 L14 6" />
			</svg>
			Trash
		</button>
	</nav>

	<div class="folders">
		<div class="folders-head">
			<h3>Projects & Folders</h3>
			<button
				type="button"
				class="folder-add"
				onclick={() => {
					newFolderOpen = !newFolderOpen;
					folderError = '';
				}}
				aria-label="New project folder"
				title="New project folder"
				disabled={!cloudEmail}
			>
				+
			</button>
		</div>

		{#if newFolderOpen}
			<form class="folder-form" onsubmit={createFolder}>
				<input
					class="folder-input"
					bind:value={newFolderName}
					placeholder="Project or folder name"
					maxlength="80"
					aria-label="New project folder name"
				/>
				<button type="submit" class="folder-save" disabled={folderBusy}>Add</button>
			</form>
		{/if}

		{#if folderError}
			<p class="folder-error">{folderError}</p>
		{/if}

		{#if !cloudEmail}
			<p class="folder-empty">Sign in to create folders.</p>
		{:else if foldersStore.loading && foldersStore.folders.length === 0}
			<p class="folder-empty">Loading…</p>
		{:else if foldersStore.folders.length === 0}
			<p class="folder-empty">No folders yet — tap + to add one.</p>
		{/if}

		<ul class="folder-list">
			<li class="folder-item">
				<button
					type="button"
					class="folder-row"
					class:active={foldersStore.activeFolderId === null}
					onclick={() => selectFolder(null)}
				>
					<svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
						<rect x="4" y="3" width="12" height="14" rx="1.5" />
						<line x1="7" y1="7" x2="13" y2="7" />
						<line x1="7" y1="10" x2="13" y2="10" />
					</svg>
					<span class="folder-name">All Notes</span>
					<span class="folder-count">{notesStore.notes.length}</span>
				</button>
			</li>

			{#each foldersStore.folders as folder (folder.id)}
				<li class="folder-item">
					<div class="folder-line">
						<button
							type="button"
							class="folder-row"
							class:active={foldersStore.activeFolderId === folder.id}
							onclick={() => selectFolder(folder.id)}
						>
							<span class="dot" style="background: {folder.color}"></span>
							<span class="folder-name">{folder.name}</span>
							{#if folder.is_shared}
								<span class="shared-pill" title="Shared by {folder.owner_email}">Shared</span>
							{:else if (folder.share_count ?? 0) > 0}
								<span class="shared-pill" title="Shared with {folder.share_count} email(s)">
									Team ({folder.share_count})
								</span>
							{/if}
							<span class="folder-count">{folder.note_count}</span>
						</button>
						{#if !folder.is_shared}
							<button
								type="button"
								class="folder-more"
								onclick={() => openFolderShare(folder.id, folder.name)}
								aria-label="Share {folder.name} with email"
								title="Share project with email"
							>
								<svg width="13" height="13" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6">
									<circle cx="13.2" cy="4.4" r="2.1" />
									<circle cx="4.8" cy="9" r="2.1" />
									<circle cx="13.2" cy="13.6" r="2.1" />
									<line x1="6.7" y1="8" x2="11.3" y2="5.6" />
									<line x1="6.7" y1="10" x2="11.3" y2="12.4" />
								</svg>
							</button>
							<button
								type="button"
								class="folder-more"
								onclick={() => (folderMenuId = folderMenuId === folder.id ? null : folder.id)}
								aria-label="Options for {folder.name}"
								title="Project options"
							>
								⋯
							</button>
						{/if}
					</div>

					{#if folderMenuId === folder.id}
						<div class="folder-menu">
							{#if renameId === folder.id}
								<form class="folder-form" onsubmit={(e) => saveRename(e, folder.id, folder.color)}>
									<input
										class="folder-input"
										bind:value={renameName}
										maxlength="80"
										aria-label="Rename folder"
									/>
									<button type="submit" class="folder-save" disabled={folderBusy}>Save</button>
								</form>
							{:else}
								<button
									type="button"
									class="folder-menu-item"
									onclick={() => {
										renameId = folder.id;
										renameName = folder.name;
									}}
								>
									Rename
								</button>
								<button
									type="button"
									class="folder-menu-item"
									onclick={() => openFolderShare(folder.id, folder.name)}
								>
									Share with email
								</button>
								<button
									type="button"
									class="folder-menu-item danger"
									onclick={() => deleteFolder(folder.id, folder.name)}
								>
									Delete folder
								</button>
							{/if}
						</div>
					{/if}
				</li>
			{/each}
		</ul>

		{#if foldersStore.folders.some((f) => f.is_shared)}
			<p class="folder-note">Shared folders can be edited by everyone you invited.</p>
		{/if}
	</div>

	<div class="cloud-box">
		{#if cloudEmail}
			<div class="cloud-status">
				<span class="cloud-dot" class:online={!notesStore.offline}></span>
				<span class="cloud-email" title={cloudEmail}>{cloudEmail}</span>
			</div>
			<button type="button" class="cloud-btn secondary" onclick={handleLogout}>
				Sign Out
			</button>
		{:else}
			<div class="cloud-status">
				<span class="cloud-dot"></span>
				<span class="cloud-email">Not signed in</span>
			</div>
			<button
				type="button"
				class="cloud-btn"
				onclick={() => {
					authError = '';
					showAuthModal = true;
				}}
			>
				Cloud Sign In / Sync
			</button>
		{/if}

		{#if !installed}
			<button type="button" class="cloud-btn install" onclick={handleInstall}>Install app</button>
			{#if !installPrompt && isApple}
				<p class="install-hint">Tip: tap Share, then “Add to Home Screen”.</p>
			{/if}
		{/if}
	</div>
</aside>

{#if showAuthModal}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="auth-backdrop"
		use:portal
		onclick={() => (showAuthModal = false)}
		onkeydown={(e) => {
			if (e.key === 'Escape') showAuthModal = false;
		}}
	>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="auth-card" onclick={(e) => e.stopPropagation()}>
			<header class="auth-header">
				<h3>{authMode === 'login' ? 'Sign In to NoteNest Cloud' : 'Create Cloud Account'}</h3>
				<button type="button" class="auth-close" onclick={() => (showAuthModal = false)}>
					✕
				</button>
			</header>

			<form class="auth-form" onsubmit={handleAuthSubmit}>
				{#if isTauriEnv()}
					<label class="auth-field">
						<span>Cloudflare Worker URL</span>
						<input
							type="url"
							placeholder="https://notenest-cloud.your-subdomain.workers.dev"
							bind:value={workerUrlInput}
							required
						/>
					</label>
				{/if}

				<label class="auth-field">
					<span>Email</span>
					<input type="email" placeholder="you@example.com" bind:value={emailInput} required />
				</label>

				<label class="auth-field">
					<span>Password</span>
					<input
						type="password"
						placeholder="At least 6 characters"
						minlength="6"
						bind:value={passwordInput}
						required
					/>
				</label>

				{#if authError}
					<p class="auth-error">{authError}</p>
				{/if}

				<button type="submit" class="auth-submit" disabled={authLoading}>
					{authLoading
						? 'Connecting…'
						: authMode === 'login'
							? 'Sign In & Sync'
							: 'Create Account'}
				</button>
			</form>

			<button
				type="button"
				class="auth-switch"
				onclick={() => {
					authError = '';
					authMode = authMode === 'login' ? 'register' : 'login';
				}}
			>
				{authMode === 'login'
					? "Don't have an account? Create one"
					: 'Already have an account? Sign in'}
			</button>
		</div>
	</div>
{/if}

{#if shareTarget}
	<ShareSheet
		kind={shareTarget.kind}
		targetId={shareTarget.id}
		title={shareTarget.title}
		onclose={() => (shareTarget = null)}
	/>
{/if}

<style>
	.sidebar {
		background: var(--bg-sidebar);
		border-right: 1px solid var(--border-subtle);
		display: flex;
		flex-direction: column;
		padding: 20px 16px;
		gap: 28px;
		overflow-y: auto;
	}

	.brand {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 0 4px;
	}

	.brand-logo {
		width: 28px;
		height: 28px;
		object-fit: contain;
	}

	.brand-name {
		font-size: 1.1rem;
		font-weight: 700;
		color: var(--text-primary);
	}

	.nav {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.nav-item {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 9px 12px;
		border-radius: 8px;
		font-size: 0.9rem;
		font-weight: 500;
		color: var(--text-secondary);
		text-align: left;
	}

	.nav-item:hover:not(.disabled) {
		background: var(--bg-card-hover);
		color: var(--text-primary);
	}

	.nav-item.active {
		background: var(--accent-gold);
		color: #241a10;
		font-weight: 700;
	}

	.nav-item.disabled {
		opacity: 0.5;
		cursor: default;
	}

	.folders h3 {
		font-size: 0.72rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--text-secondary);
		margin: 0;
	}

	.folders-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0 4px 6px;
	}

	.folder-add {
		width: 24px;
		height: 24px;
		border-radius: 7px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		color: var(--text-primary);
		font-size: 1rem;
		line-height: 1;
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.folder-add:disabled {
		opacity: 0.4;
	}

	.folder-form {
		display: flex;
		gap: 6px;
		margin: 0 4px 8px;
	}

	.folder-input {
		flex: 1;
		min-width: 0;
		height: 32px;
		padding: 0 9px;
		border-radius: 8px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		color: var(--text-primary);
		font-size: 0.82rem;
	}

	.folder-input:focus {
		outline: none;
		border-color: var(--accent-gold);
	}

	.folder-save {
		padding: 0 10px;
		border-radius: 8px;
		background: var(--accent-gold);
		color: #241a10;
		font-size: 0.78rem;
		font-weight: 700;
	}

	.folder-error {
		margin: 0 4px 8px;
		font-size: 0.72rem;
		line-height: 1.4;
		color: #ffb3b3;
	}

	.folder-empty {
		margin: 4px;
		font-size: 0.76rem;
		color: var(--text-secondary);
		opacity: 0.75;
	}

	.folder-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.folder-item {
		position: relative;
	}

	.folder-line {
		display: flex;
		align-items: center;
		gap: 2px;
	}

	.folder-row {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 7px 8px;
		border-radius: 8px;
		font-size: 0.85rem;
		color: var(--text-secondary);
		text-align: left;
	}

	.folder-row:hover {
		background: var(--bg-card-hover);
		color: var(--text-primary);
	}

	.folder-row.active {
		background: rgba(227, 168, 63, 0.16);
		color: var(--text-primary);
		box-shadow: inset 2px 0 0 var(--accent-gold);
	}

	.folder-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.folder-count {
		font-size: 0.7rem;
		opacity: 0.65;
		flex-shrink: 0;
	}

	.shared-pill {
		font-size: 0.58rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		font-weight: 700;
		color: #8fd3ff;
		background: rgba(0, 199, 255, 0.12);
		border: 1px solid rgba(0, 199, 255, 0.35);
		border-radius: 999px;
		padding: 1px 5px;
		flex-shrink: 0;
	}

	.folder-more {
		width: 24px;
		height: 26px;
		border-radius: 7px;
		color: var(--text-secondary);
		font-size: 1rem;
		line-height: 1;
		flex-shrink: 0;
	}

	.folder-more:hover {
		background: var(--bg-card-hover);
		color: var(--accent-gold);
	}

	.folder-menu {
		margin: 2px 0 6px 8px;
		padding: 4px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		border-radius: 9px;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.folder-menu-item {
		text-align: left;
		padding: 7px 9px;
		border-radius: 6px;
		font-size: 0.8rem;
		color: var(--text-secondary);
	}

	.folder-menu-item:hover {
		background: var(--bg-card-hover);
		color: var(--text-primary);
	}

	.folder-menu-item.danger {
		color: #ff9b9b;
	}

	.folder-note {
		margin: 8px 4px 0;
		font-size: 0.7rem;
		line-height: 1.4;
		color: var(--text-secondary);
		opacity: 0.7;
	}

	.dot {
		width: 9px;
		height: 9px;
		border-radius: 50%;
		flex-shrink: 0;
	}

	.cloud-box {
		margin-top: auto;
		padding: 12px;
		border-radius: 10px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.cloud-status {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}

	.cloud-dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--text-secondary);
		opacity: 0.6;
		flex-shrink: 0;
	}

	.cloud-dot.online {
		background: #34c759;
		opacity: 1;
		box-shadow: 0 0 8px rgba(52, 199, 89, 0.8);
	}

	.cloud-email {
		font-size: 0.78rem;
		color: var(--text-secondary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.cloud-btn {
		padding: 7px 10px;
		border-radius: 7px;
		font-size: 0.78rem;
		font-weight: 600;
		background: var(--accent-gold);
		color: #241a10;
		text-align: center;
	}

	.cloud-btn:hover {
		background: var(--accent-gold-deep);
	}

	.cloud-btn.secondary {
		background: var(--bg-card-hover);
		color: var(--text-primary);
		border: 1px solid var(--border-subtle);
	}

	.cloud-btn.install {
		background: var(--bg-card-hover);
		color: var(--accent-gold);
		border: 1px solid rgba(227, 168, 63, 0.45);
	}

	.install-hint {
		display: none;
		margin: 0;
		font-size: 0.7rem;
		line-height: 1.4;
		color: var(--text-secondary);
		opacity: 0.75;
	}

	.auth-backdrop {
		position: fixed;
		inset: 0;
		background: rgba(10, 7, 4, 0.78);
		backdrop-filter: blur(4px);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 1000;
		padding: 20px;
	}

	.auth-card {
		width: min(400px, 100%);
		max-height: calc(100dvh - 40px);
		overflow-y: auto;
		background: var(--bg-panel);
		border: 1px solid rgba(227, 168, 63, 0.35);
		box-shadow: 0 0 32px rgba(0, 0, 0, 0.65);
		border-radius: 14px;
		padding: 20px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.auth-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.auth-header h3 {
		margin: 0;
		font-size: 1rem;
		color: var(--text-primary);
	}

	.auth-close {
		color: var(--text-secondary);
		padding: 4px 6px;
	}

	.auth-form {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.auth-field {
		display: flex;
		flex-direction: column;
		gap: 5px;
		font-size: 0.78rem;
		color: var(--text-secondary);
	}

	.auth-field input {
		padding: 9px 11px;
		border-radius: 8px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		color: var(--text-primary);
		font-size: 0.86rem;
	}

	.auth-field input:focus {
		border-color: var(--accent-gold);
	}

	.auth-error {
		margin: 0;
		font-size: 0.78rem;
		color: #ff7b7b;
	}

	.auth-submit {
		padding: 10px;
		border-radius: 8px;
		background: var(--accent-gold);
		color: #241a10;
		font-weight: 700;
		font-size: 0.88rem;
	}

	.auth-switch {
		font-size: 0.78rem;
		color: var(--accent-gold);
		text-align: center;
	}

	@media (max-width: 768px) {
		.auth-field input {
			font-size: 16px;
		}

		.install-hint {
			display: block;
		}

		.cloud-btn {
			padding: 10px 12px;
			font-size: 0.82rem;
		}
	}
</style>
