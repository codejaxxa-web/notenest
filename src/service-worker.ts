/// <reference types="@sveltejs/kit" />
/// <reference lib="webworker" />

import { build, files, version } from '$service-worker';

const sw = self as unknown as ServiceWorkerGlobalScope;

const CACHE = `notenest-${version}`;
const APP_SHELL = [...build, ...files, '/'];

sw.addEventListener('install', (event) => {
	event.waitUntil(
		caches.open(CACHE).then(async (cache) => {
			// Cache each asset independently so one missing file can't fail the install.
			await Promise.all(APP_SHELL.map((asset) => cache.add(asset).catch(() => undefined)));
		})
		// NOTE: no skipWaiting() here on purpose. A new worker must stay in the
		// "waiting" state so the app can show its "new version ready" prompt and
		// let the user apply it. Calling skipWaiting() on install swapped the
		// worker underneath a page that kept running the OLD javascript, which is
		// why deploys never reached the browser. The waiting worker is released
		// by the SKIP_WAITING message below.
	);
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
			.then(() => sw.clients.claim())
	);
});

sw.addEventListener('message', (event) => {
	if (event.data?.type === 'SKIP_WAITING') {
		sw.skipWaiting();
	}
});

sw.addEventListener('fetch', (event) => {
	const request = event.request;
	if (request.method !== 'GET') return;

	const url = new URL(request.url);
	if (url.origin !== sw.location.origin) return;
	if (url.pathname.startsWith('/api/')) return;

	// App navigations: always go to the network, bypassing the browser's own HTTP
	// cache, so a redeploy is picked up. Without no-store the browser could hand
	// back a stale index.html pointing at the previous build's bundles.
	if (request.mode === 'navigate') {
		event.respondWith(
			(async () => {
				try {
					const response = await fetch(request, { cache: 'no-store' });
					if (response.ok) {
						const cache = await caches.open(CACHE);
						cache.put('/', response.clone()).catch(() => undefined);
					}
					return response;
				} catch {
					return (await caches.match('/')) ?? (await caches.match(request)) ?? Response.error();
				}
			})()
		);
		return;
	}

	// Build output is content-hashed, so a cached copy can never be stale.
	const immutable = url.pathname.startsWith('/_app/immutable/');

	event.respondWith(
		(async () => {
			const cached = await caches.match(request);

			if (cached && immutable) return cached;

			// Everything else (manifest, icons, service worker shell files) is
			// served from cache but refreshed in the background, so a changed
			// manifest or icon lands on the next load instead of never.
			const network = fetch(request)
				.then(async (response) => {
					if (response.ok && response.type === 'basic') {
						const cache = await caches.open(CACHE);
						cache.put(request, response.clone()).catch(() => undefined);
					}
					return response;
				})
				.catch(() => undefined);

			if (cached) {
				void network;
				return cached;
			}

			return (await network) ?? Response.error();
		})()
	);
});
