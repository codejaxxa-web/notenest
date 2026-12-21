import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	preprocess: vitePreprocess(),
	kit: {
		// SPA build: the Cloudflare Worker serves build/ and the app talks to /api/*.
		adapter: adapter({
			fallback: 'index.html',
			precompress: false
		})
	}
};

export default config;
