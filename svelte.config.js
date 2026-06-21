import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import preprocess from 'svelte-preprocess';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	preprocess: [
		vitePreprocess(),
		preprocess({
			postcss: true
		})
	],
	compilerOptions: {
		// Enable Svelte 5 runes for better reactivity and performance
		runes: true
	},
	kit: {
		// No adapter needed for direct Tauri/Svelte dev
		alias: {
			$taskflow: './src/taskflow'
		}
	},
	onwarn: (warning, handler) => {
		// Suppress CSS @apply warnings from Tailwind
		if (warning.code === 'css-unused-selector' && warning.message.includes('@apply')) {
			return;
		}
		// Suppress CSS unknown at-rule warnings for @apply
		if (warning.code === 'css-unknown-at-rule' && warning.message.includes('@apply')) {
			return;
		}
		// Call the default handler for other warnings
		handler(warning);
	}
};

export default config;
