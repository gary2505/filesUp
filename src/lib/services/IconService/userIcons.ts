// User custom icons JSON management
// Allows users to override default icons with custom ones

import { invoke } from '$lib/tauri/ipc';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';

export interface UserIconConfig {
	version: number;
	extensions: Record<string, string>; // ".pdf" → "path/to/icon.png"
	folders: Record<string, string>; // "Documents" → "path/to/folder.png"
	mimeTypes: Record<string, string>; // "image/*" → "path/to/image.png"
}

const DEFAULT_CONFIG: UserIconConfig = {
	version: 1,
	extensions: {},
	folders: {},
	mimeTypes: {}
};

export class UserIconManager {
	private configPath: string | null = null;
	private config: UserIconConfig = DEFAULT_CONFIG;
	private initialized = false;

	/**
	 * Initialize the user icon manager
	 */
	async initialize(): Promise<void> {
		if (this.initialized) return;

		try {
			// Get config directory using existing command
			const settingsPath = await invoke<string>('get_settings_path');
			// Replace settings.json with userIcons.json
			this.configPath = settingsPath.replace('settings.json', 'userIcons.json');

			// Load existing config or create default
			await this.loadConfig();

			this.initialized = true;
		} catch (error) {
			console.warn('Failed to initialize UserIconManager:', error);
			this.config = DEFAULT_CONFIG;
			this.initialized = true;
		}
	}

	/**
	 * Load configuration from file
	 */
	async loadConfig(): Promise<UserIconConfig> {
		if (!this.configPath) {
			await this.initialize();
		}

		try {
			if (this.configPath) {
				// Try to read the file using existing command
				try {
					const content = await safeInvoke<string>(
						'read_file_content',
						{ path: this.configPath },
						() => '',
						new CancelToken()
					);
					const parsed = JSON.parse(content) as UserIconConfig;

					// Validate config structure
					this.config = {
						version: parsed.version || 1,
						extensions: parsed.extensions || {},
						folders: parsed.folders || {},
						mimeTypes: parsed.mimeTypes || {}
					};
				} catch (readError) {
					// File doesn't exist or can't be read, create default config
					await this.saveConfig(DEFAULT_CONFIG);
				}
			}
		} catch (error) {
			console.warn('Failed to load user icon config:', error);
			this.config = DEFAULT_CONFIG;
		}

		return this.config;
	}

	/**
	 * Save configuration to file
	 */
	async saveConfig(config: UserIconConfig): Promise<void> {
		if (!this.configPath) {
			await this.initialize();
		}

		try {
			if (this.configPath) {
				// Create backup of existing config if it exists
				try {
					const existingContent = await safeInvoke<string>(
						'read_file_content',
						{ path: this.configPath },
						() => '',
						new CancelToken()
					);
					const backupPath = this.configPath + '.backup';
					await safeInvoke<void>(
						'write_file_content',
						{ path: backupPath, content: existingContent },
						() => {},
						new CancelToken()
					);
				} catch (backupError) {
					// File doesn't exist yet, no backup needed
				}

				// Save new config using existing command
				await safeInvoke<void>(
					'write_file_content',
					{
						path: this.configPath,
						content: JSON.stringify(config, null, 2)
					},
					() => {},
					new CancelToken()
				);
				this.config = config;
			}
		} catch (error) {
			console.error('Failed to save user icon config:', error);
			throw error;
		}
	}

	/**
	 * Add custom icon for file extension
	 */
	async addCustomIcon(extension: string, iconPath: string): Promise<void> {
		await this.loadConfig();

		// Normalize extension (ensure it starts with .)
		const normalizedExt = extension.startsWith('.') ? extension : `.${extension}`;

		this.config.extensions[normalizedExt] = iconPath;
		await this.saveConfig(this.config);
	}

	/**
	 * Add custom icon for folder
	 */
	async addCustomFolderIcon(folderName: string, iconPath: string): Promise<void> {
		await this.loadConfig();

		this.config.folders[folderName] = iconPath;
		await this.saveConfig(this.config);
	}

	/**
	 * Add custom icon for MIME type
	 */
	async addCustomMimeIcon(mimeType: string, iconPath: string): Promise<void> {
		await this.loadConfig();

		this.config.mimeTypes[mimeType] = iconPath;
		await this.saveConfig(this.config);
	}

	/**
	 * Remove custom icon for extension
	 */
	async removeCustomIcon(extension: string): Promise<void> {
		await this.loadConfig();

		// Normalize extension (ensure it starts with .)
		const normalizedExt = extension.startsWith('.') ? extension : `.${extension}`;

		delete this.config.extensions[normalizedExt];
		await this.saveConfig(this.config);
	}

	/**
	 * Remove custom folder icon
	 */
	async removeCustomFolderIcon(folderName: string): Promise<void> {
		await this.loadConfig();

		delete this.config.folders[folderName];
		await this.saveConfig(this.config);
	}

	/**
	 * Remove custom icon for MIME type
	 */
	async removeCustomMimeIcon(mimeType: string): Promise<void> {
		await this.loadConfig();

		delete this.config.mimeTypes[mimeType];
		await this.saveConfig(this.config);
	}

	/**
	 * Get custom icon for extension
	 */
	async getCustomIcon(extension: string): Promise<string | null> {
		await this.loadConfig();

		const normalizedExt = extension.startsWith('.') ? extension : `.${extension}`;
		return this.config.extensions[normalizedExt] || null;
	}

	/**
	 * Get custom icon for folder
	 */
	async getCustomFolderIcon(folderName: string): Promise<string | null> {
		await this.loadConfig();

		return this.config.folders[folderName] || null;
	}

	/**
	 * Get custom icon for MIME type
	 */
	async getCustomMimeIcon(mimeType: string): Promise<string | null> {
		await this.loadConfig();

		return this.config.mimeTypes[mimeType] || null;
	}

	/**
	 * Get all custom icons
	 */
	async getAllCustomIcons(): Promise<UserIconConfig> {
		await this.loadConfig();
		return { ...this.config };
	}

	/**
	 * Reset to default configuration
	 */
	async resetToDefault(): Promise<void> {
		await this.saveConfig(DEFAULT_CONFIG);
	}

	/**
	 * Export configuration
	 */
	async exportConfig(): Promise<string> {
		await this.loadConfig();
		return JSON.stringify(this.config, null, 2);
	}

	/**
	 * Import configuration
	 */
	async importConfig(configJson: string): Promise<void> {
		try {
			const parsed = JSON.parse(configJson) as UserIconConfig;

			// Validate structure
			if (
				typeof parsed.version !== 'number' ||
				typeof parsed.extensions !== 'object' ||
				typeof parsed.folders !== 'object' ||
				typeof parsed.mimeTypes !== 'object'
			) {
				throw new Error('Invalid configuration format');
			}

			await this.saveConfig(parsed);
		} catch (error) {
			console.error('Failed to import configuration:', error);
			throw error;
		}
	}
}

// Global user icon manager instance
export const userIconManager = new UserIconManager();
