<script lang="ts">
	import { isIos, isStandalone } from '../platform';
	import { uiStore } from '../stores/ui.svelte';

	// In-app browsers (Instagram, Facebook, WhatsApp, …) have no
	// "Add to Home Screen" at all, so point people at Safari instead.
	function inAppBrowser(): string | null {
		if (typeof navigator === 'undefined') return null;
		const ua = navigator.userAgent;
		const apps: Array<[RegExp, string]> = [
			[/Instagram/i, 'Instagram'],
			[/FBAN|FBAV|FB_IAB/i, 'Facebook'],
			[/WhatsApp/i, 'WhatsApp'],
			[/Snapchat/i, 'Snapchat'],
			[/LinkedInApp/i, 'LinkedIn'],
			[/Twitter/i, 'X'],
			[/Line\//i, 'LINE'],
			[/GSA\//i, 'the Google app'],
			[/TikTok|musical_ly/i, 'TikTok']
		];
		for (const [pattern, name] of apps) {
			if (pattern.test(ua)) return name;
		}
		return null;
	}

	let copied = $state(false);
	let appName = $state<string | null>(null);
	let ios = $state(false);
	let platform = $state<'ios' | 'android' | 'desktop'>('desktop');
	let origin = $state('');

	$effect(() => {
		appName = inAppBrowser();
		ios = isIos();
		platform = ios
			? 'ios'
			: /Android/i.test(navigator.userAgent)
				? 'android'
				: 'desktop';
		origin = window.location.origin;
	});

	async function copyLink() {
		const url = window.location.origin;
		try {
			await navigator.clipboard.writeText(url);
			copied = true;
		} catch {
			try {
				const field = document.createElement('textarea');
				field.value = url;
				field.setAttribute('readonly', '');
				field.style.position = 'fixed';
				field.style.opacity = '0';
				document.body.appendChild(field);
				field.select();
				document.execCommand('copy');
				field.remove();
				copied = true;
			} catch {
				copied = false;
			}
		}
		if (copied) setTimeout(() => (copied = false), 2000);
	}

	function close() {
		uiStore.closeInstall();
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') close();
	}
</script>

{#if uiStore.installOpen}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="sheet-backdrop"
		onclick={close}
		onkeydown={onKeydown}
		role="presentation"
	>
		<div
			class="sheet"
			role="dialog"
			aria-modal="true"
			aria-labelledby="install-title"
			onclick={(e) => e.stopPropagation()}
		>
			<header class="sheet-header">
				<h2 id="install-title">Install NoteNest</h2>
				<button type="button" class="sheet-close" onclick={close} aria-label="Close">
					✕
				</button>
			</header>

			{#if isStandalone()}
				<p class="lead">NoteNest is already installed — you're using the app view right now.</p>
			{:else if appName}
				<p class="lead warning">
					You're viewing this inside <strong>{appName}</strong>, which can't add apps to the
					home screen. Open the link in Safari (iPhone) or Chrome (Android) first.
				</p>
			{:else}
				<p class="lead">
					This adds a NoteNest icon to your home screen. It opens full screen and keeps
					working offline.
				</p>
			{/if}

			{#if ios}
				<ol class="steps">
					<li>
						Open <strong>{origin}</strong> in <strong>Safari</strong>.
						<span class="sub">Private Browsing hides the option — use a normal tab.</span>
					</li>
					<li>
						Tap the <strong>Share</strong> button — the square with an arrow pointing up,
						in the toolbar.
					</li>
					<li>
						Scroll down the menu and tap <strong>Add to Home Screen</strong>.
					</li>
					<li>Tap <strong>Add</strong> in the top right.</li>
				</ol>
			{:else if platform === 'android'}
				<ol class="steps">
					<li>
						Open <strong>{origin}</strong> in <strong>Chrome</strong>.
					</li>
					<li>
						Tap the <strong>⋮</strong> menu (top right) and choose
						<strong>Install app</strong> or <strong>Add to Home screen</strong>.
					</li>
					<li>Confirm — the NoteNest icon appears in your app drawer.</li>
				</ol>
			{:else}
				<ol class="steps">
					<li>
						<strong>Chrome / Edge:</strong> click the install icon at the right end of the
						address bar.
					</li>
					<li>
						<strong>Safari (Mac):</strong> File → <strong>Add to Dock</strong>.
					</li>
					<li>
						Or use the browser menu → <strong>Install NoteNest</strong> / Add to Home
						screen.
					</li>
				</ol>
			{/if}

			{#if ios && !isStandalone()}
				<button type="button" class="sheet-btn" onclick={copyLink}>
					{copied
						? 'Link copied'
						: appName
							? 'Copy link, then open it in Safari'
							: 'Copy link to paste in Safari'}
				</button>
			{/if}

			<p class="footnote">
				Still nothing happening? Make sure the page is fully loaded, then try again — the
				option only appears for normal (non-private) browsing.
			</p>
		</div>
	</div>
{/if}

<style>
	.sheet-backdrop {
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

	.sheet {
		width: min(440px, 100%);
		max-height: calc(100dvh - 32px);
		overflow-y: auto;
		background: var(--bg-panel);
		border: 1px solid rgba(227, 168, 63, 0.35);
		border-radius: 16px;
		box-shadow: 0 16px 48px rgba(0, 0, 0, 0.7);
		padding: 18px 18px calc(18px + env(safe-area-inset-bottom, 0px));
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.sheet-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}

	.sheet-header h2 {
		margin: 0;
		font-size: 1.05rem;
		color: var(--text-primary);
	}

	.sheet-close {
		padding: 4px 8px;
		font-size: 0.9rem;
		color: var(--text-secondary);
		border-radius: 8px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
	}

	.lead {
		margin: 0;
		font-size: 0.84rem;
		line-height: 1.5;
		color: var(--text-secondary);
	}

	.lead.warning {
		color: #ffcf7a;
		background: rgba(227, 168, 63, 0.1);
		border: 1px solid rgba(227, 168, 63, 0.35);
		border-radius: 10px;
		padding: 10px 12px;
	}

	.steps {
		margin: 0;
		padding-left: 20px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		font-size: 0.84rem;
		line-height: 1.45;
		color: var(--text-secondary);
	}

	.steps strong {
		color: var(--text-primary);
	}

	.steps .sub {
		display: block;
		margin-top: 3px;
		font-size: 0.75rem;
		opacity: 0.8;
	}

	.sheet-btn {
		padding: 11px 14px;
		border-radius: 10px;
		background: var(--accent-gold);
		color: #241a10;
		font-weight: 700;
		font-size: 0.85rem;
	}

	.sheet-btn:hover {
		background: var(--accent-gold-deep);
	}

	.footnote {
		margin: 0;
		font-size: 0.72rem;
		line-height: 1.45;
		color: var(--text-secondary);
		opacity: 0.75;
	}

	@media (min-width: 769px) {
		.sheet-backdrop {
			align-items: center;
		}
	}
</style>
