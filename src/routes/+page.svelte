<script lang="ts">
	import { onMount } from 'svelte';
	import Sidebar from '../lib/components/Sidebar.svelte';
	import NoteList from '../lib/components/NoteList.svelte';
	import NoteEditor from '../lib/components/NoteEditor.svelte';
	import { notesStore } from '../lib/stores/notes.svelte';
	import { foldersStore } from '../lib/stores/folders.svelte';

	let drawerOpen = $state(false);
	let isMobile = $state(false);

	onMount(() => {
		notesStore.init();

		const mq = window.matchMedia('(max-width: 768px)');
		const syncViewport = () => (isMobile = mq.matches);
		syncViewport();
		mq.addEventListener('change', syncViewport);

		history.replaceState({ ...(history.state ?? {}), nnRoot: true }, '');

		const onPopState = () => {
			if (drawerOpen) {
				drawerOpen = false;
				return;
			}
			if (notesStore.activeNoteId !== null) {
				notesStore.closeNote();
			}
		};
		window.addEventListener('popstate', onPopState);

		// PWA shortcut: /?new=1 creates a note immediately.
		const params = new URLSearchParams(window.location.search);
		if (params.get('new') === '1') {
			params.delete('new');
			const qs = params.toString();
			history.replaceState(
				history.state,
				'',
				`${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`
			);
			void notesStore.create();
		}

		return () => {
			mq.removeEventListener('change', syncViewport);
			window.removeEventListener('popstate', onPopState);
		};
	});

	// Keep Android's back gesture inside the app: one overlay entry per open
	// drawer/editor, so back closes the overlay instead of leaving NoteNest.
	$effect(() => {
		if (!isMobile) return;
		const overlayOpen = drawerOpen || notesStore.activeNoteId !== null;
		if (overlayOpen && !history.state?.nnOverlay) {
			history.pushState({ ...(history.state ?? {}), nnOverlay: true }, '');
		}
	});

	$effect(() => {
		if (notesStore.activeNoteId !== null) drawerOpen = false;
	});

	function closeDrawer() {
		if (isMobile && history.state?.nnOverlay) {
			history.back();
		} else {
			drawerOpen = false;
		}
	}

	function closeEditor() {
		if (isMobile && history.state?.nnOverlay) {
			history.back();
		} else {
			notesStore.closeNote();
		}
	}

	function createNote() {
		drawerOpen = false;
		const folder = foldersStore.activeFolder;
		const targetFolderId = folder && folder.can_edit === false ? null : foldersStore.activeFolderId;
		void notesStore.create(targetFolderId).then(() => foldersStore.load());
	}
</script>

<div class="app-shell" class:editing={notesStore.activeNoteId !== null}>
	<header class="mobile-topbar">
		<button class="mob-icon" type="button" onclick={() => (drawerOpen = true)} aria-label="Open menu">
			<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.7">
				<line x1="2.5" y1="5" x2="15.5" y2="5" />
				<line x1="2.5" y1="9" x2="15.5" y2="9" />
				<line x1="2.5" y1="13" x2="15.5" y2="13" />
			</svg>
		</button>
		<div class="mob-brand-wrap">
			<img src="/logo.png" alt="" class="mob-logo" />
			<span class="mob-brand">NoteNest</span>
		</div>
		<div class="mob-actions">
			{#if notesStore.offline}
				<span class="offline-pill" title="Working offline">Offline</span>
			{/if}
			<button class="mob-new" type="button" onclick={createNote} aria-label="New note">+</button>
		</div>
	</header>

	{#if drawerOpen}
		<button
			class="drawer-backdrop"
			type="button"
			aria-label="Close menu"
			onclick={closeDrawer}
		></button>
	{/if}

	<div class="col-sidebar" class:open={drawerOpen}>
		<Sidebar onclose={() => (drawerOpen = false)} />
	</div>
	<div class="col-list"><NoteList /></div>
	<div class="col-editor"><NoteEditor onback={closeEditor} /></div>
</div>

<style>
	.app-shell {
		display: grid;
		grid-template-columns: 260px 320px 1fr;
		height: 100vh;
		height: 100dvh;
		overflow: hidden;
		background: var(--bg-app);
		color: var(--text-primary);
	}

	.mobile-topbar {
		display: none;
	}

	.col-sidebar,
	.col-list,
	.col-editor {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
	}

	.col-sidebar :global(.sidebar) {
		flex: 1;
		min-height: 0;
	}

	.col-list :global(.note-list) {
		flex: 1;
		min-height: 0;
	}

	.col-editor :global(.editor) {
		flex: 1;
		min-height: 0;
	}

	@media (max-width: 768px) {
		.app-shell {
			display: flex;
			flex-direction: column;
			height: 100vh;
			height: 100dvh;
		}

		.mobile-topbar {
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 10px;
			flex-shrink: 0;
			padding: 8px 12px;
			padding-top: calc(8px + env(safe-area-inset-top, 0px));
			background: var(--bg-sidebar);
			border-bottom: 1px solid var(--border-subtle);
			z-index: 20;
		}

		.mob-icon {
			display: flex;
			align-items: center;
			justify-content: center;
			width: 36px;
			height: 36px;
			border-radius: 9px;
			background: var(--bg-card);
			border: 1px solid var(--border-subtle);
			color: var(--text-primary);
			flex-shrink: 0;
		}

		.mob-brand-wrap {
			display: flex;
			align-items: center;
			gap: 8px;
			min-width: 0;
		}

		.mob-logo {
			width: 24px;
			height: 24px;
			object-fit: contain;
		}

		.mob-brand {
			font-size: 1rem;
			font-weight: 700;
			color: var(--text-primary);
		}

		.mob-actions {
			display: flex;
			align-items: center;
			gap: 8px;
		}

		.mob-new {
			width: 36px;
			height: 36px;
			border-radius: 9px;
			background: var(--accent-gold);
			color: #241a10;
			font-size: 1.35rem;
			font-weight: 700;
			line-height: 1;
			flex-shrink: 0;
		}

		.offline-pill {
			font-size: 0.64rem;
			font-weight: 700;
			text-transform: uppercase;
			letter-spacing: 0.04em;
			color: #ffcf7a;
			background: rgba(227, 168, 63, 0.14);
			border: 1px solid rgba(227, 168, 63, 0.4);
			padding: 3px 7px;
			border-radius: 999px;
		}

		.drawer-backdrop {
			position: fixed;
			inset: 0;
			z-index: 60;
			background: rgba(0, 0, 0, 0.58);
			border: none;
		}

		.col-sidebar {
			position: fixed;
			top: 0;
			bottom: 0;
			left: 0;
			width: min(300px, 86vw);
			z-index: 70;
			background: var(--bg-sidebar);
			box-shadow: 10px 0 32px rgba(0, 0, 0, 0.55);
			transform: translateX(-103%);
			transition: transform 0.22s ease;
			will-change: transform;
		}

		.col-sidebar.open {
			transform: translateX(0);
		}

		.col-sidebar :global(.sidebar) {
			height: 100%;
			padding-top: calc(20px + env(safe-area-inset-top, 0px));
			padding-bottom: calc(20px + env(safe-area-inset-bottom, 0px));
		}

		.col-list,
		.col-editor {
			flex: 1;
			min-height: 0;
		}

		.col-editor {
			display: none;
		}

		.app-shell.editing .mobile-topbar {
			display: none;
		}

		.app-shell.editing .col-list {
			display: none;
		}

		.app-shell.editing .col-editor {
			display: flex;
		}
	}
</style>
