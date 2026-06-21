import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import path from 'path';

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
	plugins: [sveltekit()],
	clearScreen: false,
	server: {
		port: 1420,
		strictPort: true,
		host: host || false,
		fs: {
			allow: ['..'] // Allow serving files from parent directory (fixes Chrome DevTools)
		},
		hmr: host
			? {
					protocol: 'ws',
					host,
					port: 1421,
					overlay: true // Show HMR errors as overlay instead of white screen
				}
			: {
					overlay: true // Show HMR errors as overlay instead of white screen
				},
		watch: {
			ignored: ['**/src-tauri/**'],
			// 🔧 Better file watching on Windows (prevents ERR_NETWORK_CHANGED)
			usePolling: false, // Use native FS events for better performance
			// Debounce to reduce rapid reload issues
			awaitWriteFinish: {
				stabilityThreshold: 100,
				pollInterval: 100
			}
		}
	},
	optimizeDeps: {
		exclude: ['@tauri-apps/api'] // let it load at runtime via dynamic import
	},
	resolve: {
		alias: {
			$lib: path.resolve('./src/lib'),
			$taskflow: path.resolve('./src/taskflow')
		}
	},
	// Only externalize for SSR build, not dev
	build: {
		target: ['es2021', 'chrome100', 'safari13'],
		rollupOptions: {
			external: (id) => {
				// Only externalize Tauri imports during SSR build
				return process.env.BUILDING_SSR === 'true' && id.startsWith('@tauri-apps/');
			}
		}
	},
	ssr: {
		external: [
			'@tauri-apps/api/tauri',
			'@tauri-apps/api/core',
			'@tauri-apps/api/fs',
			'@tauri-apps/api/path',
			'@tauri-apps/api/window',
			'@tauri-apps/api/dialog',
			'@tauri-apps/api/event',
			'@tauri-apps/api/shell'
		]
	}
});
