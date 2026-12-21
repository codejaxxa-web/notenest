<script lang="ts">
	import '../lib/theme.css';
	import { onMount } from 'svelte';
	import { runAttachmentBackfill } from '../lib/api';
	import InstallSheet from '../lib/components/InstallSheet.svelte';
	import NoteBot from '../lib/components/NoteBot.svelte';

	let { children } = $props();

	let updateReady = $state(false);
	let waitingWorker: ServiceWorker | null = null;
	let applyingUpdate = false;

	onMount(() => {
		if (!('serviceWorker' in navigator)) return;

		navigator.serviceWorker.addEventListener('controllerchange', () => {
			// Only reload when the user explicitly applied an update. The first
			// install also claims clients and must not cause a surprise refresh.
			if (applyingUpdate) location.reload();
		});

		navigator.serviceWorker
			.getRegistration()
			.then((registration) => {
				if (!registration) return;

				if (registration.waiting && navigator.serviceWorker.controller) {
					waitingWorker = registration.waiting;
					updateReady = true;
				}

				registration.addEventListener('updatefound', () => {
					const installing = registration.installing;
					installing?.addEventListener('statechange', () => {
						if (installing.state === 'installed' && navigator.serviceWorker.controller) {
							waitingWorker = installing;
							updateReady = true;
						}
					});
				});
			})
			.catch(() => undefined);

		// Ask the browser to re-check the service worker script. Without this the
		// browser only looks on a hard navigation, so a deploy could sit unnoticed
		// for as long as the app stayed open.
		const checkForUpdate = () => {
			navigator.serviceWorker
				.getRegistration()
				.then((registration) => registration?.update())
				.catch(() => undefined);
		};
		checkForUpdate();

		// Move any of this user's attachments that are still stored inline into
		// R2. Runs once per app start, in the background, and never blocks the UI.
		// Delayed so it does not compete with the first paint or the note load.
		const backfillTimer = setTimeout(() => {
			void runAttachmentBackfill();
		}, 4000);
		const onVisible = () => {
			if (document.visibilityState === 'visible') checkForUpdate();
		};
		document.addEventListener('visibilitychange', onVisible);
		const updateTimer = setInterval(checkForUpdate, 15 * 60 * 1000);

		return () => {
			document.removeEventListener('visibilitychange', onVisible);
			clearInterval(updateTimer);
			clearTimeout(backfillTimer);
		};
	});

	function applyUpdate() {
		applyingUpdate = true;
		if (waitingWorker) {
			waitingWorker.postMessage({ type: 'SKIP_WAITING' });
		} else {
			location.reload();
		}
	}
</script>

{@render children()}

<InstallSheet />
<NoteBot />

{#if updateReady}
	<div class="update-toast" role="status">
		<span>A new NoteNest version is ready.</span>
		<button type="button" onclick={applyUpdate}>Reload</button>
	</div>
{/if}

<style>
	.update-toast {
		position: fixed;
		left: 50%;
		bottom: calc(16px + env(safe-area-inset-bottom, 0px));
		transform: translateX(-50%);
		z-index: 300;
		display: flex;
		align-items: center;
		justify-content: center;
		flex-wrap: wrap;
		gap: 12px;
		padding: 10px 14px;
		border-radius: 12px;
		background: var(--bg-card);
		border: 1px solid rgba(227, 168, 63, 0.5);
		box-shadow: 0 8px 32px rgba(0, 0, 0, 0.55);
		font-size: 0.85rem;
		color: var(--text-primary);
		width: max-content;
		max-width: calc(100vw - 24px);
		text-align: center;
	}

	.update-toast button {
		padding: 6px 12px;
		border-radius: 8px;
		background: var(--accent-gold);
		color: #241a10;
		font-weight: 700;
		font-size: 0.8rem;
		white-space: nowrap;
	}
</style>
