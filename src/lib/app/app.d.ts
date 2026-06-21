// See https://svelte.dev/docs/kit/types#app
// for information about these interfaces
/// <reference types="vite/client" />
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}

	// Tauri API extensions
	interface Window {
		__TAURI__?: any;
		settings?: {
			load: (key: string, defaultValue?: any) => Promise<any>;
			save: (key: string, value: any) => Promise<void>;
		};
	}

	// Vite environment variables
	interface ImportMetaEnv {
		readonly DEV: boolean;
		readonly PROD: boolean;
		readonly MODE: string;
		readonly BASE_URL: string;
		readonly SSR: boolean;
		// Add other env variables here as needed
	}

	interface ImportMeta {
		readonly env: ImportMetaEnv;
	}

	// Notification interface for toast notifications
	interface ToastNotification {
		message: string;
		type: 'success' | 'error' | 'info' | 'warning';
	}

	// Fix for Svelte HTML namespace issues
	namespace svelteHTML {
		interface HTMLAttributes<T> {
			// Add any custom attributes here if needed
		}
	}
}

export {};
