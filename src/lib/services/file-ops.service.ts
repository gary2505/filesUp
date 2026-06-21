/**
 * Enhanced File Operations Service
 * Uses the improved atomic rename_folder Tauri command
 */

import { invoke } from '$lib/tauri/ipc';
import { sanitizeFolderName, generateUniqueFolderName } from '../shared/folderNameValidation';
import {
	normalizeName,
	validatePortableName,
	type NameKind,
	type NameValidationResult
} from '$lib/shared/namePolicy';
import { createDebugLogger } from '$lib/system/index';

export interface RenameResult {
	success: boolean;
	message: string;
	old_path: string;
	new_path: string;
}

export interface RenameOperationResult extends RenameResult {
	oldName: string;
	newName: string;
}

export interface RenameOptions {
	validateName?: boolean;
	autoSanitize?: boolean;
	allowOverwrite?: boolean;
	kind?: NameKind;
}

const debug = createDebugLogger('FileOpsService');

export class FileOperationsService {
	/**
	 * Renames a folder using the enhanced atomic backend command
	 * This is the new "best practice" implementation
	 */
	static async renameFolderAtomic(
		folderPath: string,
		newName: string,
		options: RenameOptions = {}
	): Promise<RenameOperationResult> {
		debug.debug('fs', 'renameFolderStart', 'Starting atomic folder rename', {
			folderPath,
			newName,
			options,
			timestamp: performance.now()
		});
		const { validateName = true, autoSanitize = false, allowOverwrite = false } = options;

		try {
			// Extract current name for response
			const pathSeparator = folderPath.includes('\\') ? '\\' : '/';
			const lastSeparatorIndex = folderPath.lastIndexOf(pathSeparator);
			const currentName = folderPath.substring(lastSeparatorIndex + 1);

			// Check if name actually changed
			if (newName === currentName) {
				debug.debug('fs', 'renameNoChange', 'Rename skipped - no change needed', {
					folderPath,
					currentName,
					newName
				});
				return {
					success: true,
					message: 'No changes needed',
					old_path: folderPath,
					new_path: folderPath,
					oldName: currentName,
					newName: currentName
				};
			}

			let finalName = newName;

			// Frontend validation (backend will also validate)
			if (validateName) {
				debug.debug('fs', 'renameValidation', 'Validating folder name', {
					originalName: newName,
					folderPath
				});

				const validation = validatePortableName(newName, 'folder');

				if (!validation.ok) {
					const firstError = validation.issues.find((issue) => issue.severity === 'error');
					debug.debug('fs', 'renameValidationFailed', 'Folder name validation failed', {
						originalName: newName,
						errors: validation.issues,
						autoSanitize
					});

					if (autoSanitize) {
						const sanitized = sanitizeFolderName(newName);
						const sanitizedValidation = validatePortableName(sanitized, 'folder');

						if (!sanitizedValidation.ok) {
							const sanitizedError = sanitizedValidation.issues.find(
								(issue) => issue.severity === 'error'
							);
							return {
								success: false,
								message: sanitizedError?.message || firstError?.message || 'Invalid folder name',
								old_path: folderPath,
								new_path: folderPath,
								oldName: currentName,
								newName
							};
						}

						finalName = sanitizedValidation.normalized;
						debug.debug('fs', 'renameNameSanitized', 'Folder name sanitized', {
							originalName: newName,
							sanitizedName: finalName
						});
						console.warn(`[FileOperations] Name sanitized: "${newName}" → "${finalName}"`);
					} else {
						return {
							success: false,
							message: firstError?.message || 'Invalid folder name',
							old_path: folderPath,
							new_path: folderPath,
							oldName: currentName,
							newName
						};
					}
				} else {
					finalName = validation.normalized;
					debug.debug('fs', 'renameValidationPassed', 'Folder name validation passed', {
						originalName: newName,
						finalName,
						wasSanitized: finalName !== newName
					});
				}
			} else {
				finalName = normalizeName(newName);
			}

			// Call the enhanced backend command
			debug.debug('fs', 'renameInvokeBackend', 'Invoking backend rename command', {
				from: folderPath,
				newName: finalName,
				overwrite: allowOverwrite,
				timestamp: performance.now()
			});

			const result = await invoke<RenameResult>('rename_folder', {
				from: folderPath,
				newName: finalName,
				overwrite: allowOverwrite
			});

			debug.debug('fs', 'renameBackendResult', 'Backend rename result received', {
				success: result.success,
				message: result.message,
				oldPath: result.old_path,
				newPath: result.new_path,
				timestamp: performance.now()
			});

			return {
				success: result.success,
				message: result.message,
				old_path: result.old_path,
				new_path: result.new_path,
				oldName: currentName,
				newName: finalName
			};
		} catch (error) {
			const errorMessage = error instanceof Error ? error.message : String(error);
			debug.debug('fs', 'renameError', 'Folder rename operation failed', {
				folderPath,
				newName,
				error: errorMessage,
				errorType: error instanceof Error ? error.constructor.name : typeof error,
				timestamp: performance.now()
			});

			return {
				success: false,
				message: `Rename operation failed: ${errorMessage}`,
				old_path: folderPath,
				new_path: folderPath,
				oldName: FileOperationsService.extractFileName(folderPath),
				newName: newName
			};
		}
	}

	/**
	 * Legacy rename method for backwards compatibility
	 * Uses the old rename_item command
	 */
	static async renameItem(
		oldPath: string,
		newName: string,
		options: RenameOptions = {}
	): Promise<RenameOperationResult> {
		debug.debug('fs', 'renameItemStart', 'Starting legacy rename item', {
			oldPath,
			newName,
			options,
			timestamp: performance.now()
		});
		const { validateName = true, autoSanitize = false, allowOverwrite = false } = options;

		try {
			// Extract current name and parent path
			const pathSeparator = oldPath.includes('\\') ? '\\' : '/';
			const lastSeparatorIndex = oldPath.lastIndexOf(pathSeparator);
			const currentName = oldPath.substring(lastSeparatorIndex + 1);
			const parentPath = oldPath.substring(0, lastSeparatorIndex);

			// Check if name actually changed
			if (newName === currentName) {
				return {
					success: true,
					message: 'No changes made',
					old_path: oldPath,
					new_path: oldPath,
					oldName: currentName,
					newName: currentName
				};
			}

			let finalName = newName;

			// Validate the new name if requested
			if (validateName) {
				const kind = options.kind ?? 'file';
				const validation = validatePortableName(newName, kind);

				if (!validation.ok) {
					const firstError = validation.issues.find((issue) => issue.severity === 'error');

					if (autoSanitize && kind === 'folder') {
						const sanitized = sanitizeFolderName(newName);
						const sanitizedValidation = validatePortableName(sanitized, kind);

						if (sanitizedValidation.ok) {
							finalName = sanitizedValidation.normalized;
							console.warn(`[FileOperations] Name sanitized: "${newName}" → "${finalName}"`);
						} else {
							const sanitizedError = sanitizedValidation.issues.find(
								(issue) => issue.severity === 'error'
							);
							return {
								success: false,
								message: sanitizedError?.message || firstError?.message || 'Invalid name',
								old_path: oldPath,
								new_path: oldPath,
								oldName: currentName,
								newName
							};
						}
					} else {
						return {
							success: false,
							message: firstError?.message || 'Invalid name',
							old_path: oldPath,
							new_path: oldPath,
							oldName: currentName,
							newName
						};
					}
				} else {
					finalName = validation.normalized;
				}
			} else {
				finalName = normalizeName(newName);
			}

			// Build the new path
			const newPath = parentPath ? `${parentPath}${pathSeparator}${finalName}` : finalName;

			// Call the legacy backend command
			const result = await invoke<{ success: boolean; message: string; path?: string }>(
				'rename_item',
				{
					oldPath,
					newPath
				}
			);

			return {
				success: result.success,
				message: result.message,
				old_path: oldPath,
				new_path: result.success ? newPath : oldPath,
				oldName: currentName,
				newName: result.success ? finalName : currentName
			};
		} catch (error) {
			const errorMessage = error instanceof Error ? error.message : String(error);
			return {
				success: false,
				message: `Rename operation failed: ${errorMessage}`,
				old_path: oldPath,
				new_path: oldPath,
				oldName: FileOperationsService.extractFileName(oldPath),
				newName: newName
			};
		}
	}

	/**
	 * Batch rename multiple items
	 */
	static async batchRename(
		items: Array<{ path: string; newName: string }>,
		options: RenameOptions = {}
	): Promise<RenameOperationResult[]> {
		const results: RenameOperationResult[] = [];

		for (const item of items) {
			// Use the atomic method for folders, fallback to legacy for files
			const result = await FileOperationsService.renameFolderAtomic(
				item.path,
				item.newName,
				options
			);
			results.push(result);

			// If one fails and we're not allowing overwrites, stop
			if (!result.success && !options.allowOverwrite) {
				break;
			}
		}

		return results;
	}

	/**
	 * Check if a folder name is available in the given directory
	 */
	static async isNameAvailable(parentPath: string, name: string): Promise<boolean> {
		try {
			const pathSeparator = parentPath.includes('\\') ? '\\' : '/';
			const fullPath = `${parentPath}${pathSeparator}${name}`;

			// Try to get directory contents to check if name exists
			const contents = await invoke<Array<{ name: string; path: string }>>('list_dir', {
				path: parentPath
			});

			return !contents.some((item) => item.name.toLowerCase() === name.toLowerCase());
		} catch {
			// If we can't check, assume it's not available for safety
			return false;
		}
	}

	/**
	 * Generate a unique name for a folder in the given directory
	 */
	static async generateUniqueName(parentPath: string, baseName: string): Promise<string> {
		try {
			const contents = await invoke<Array<{ name: string; path: string }>>('list_dir', {
				path: parentPath
			});

			const existingNames = contents.map((item) => item.name);
			return generateUniqueFolderName(baseName, existingNames);
		} catch {
			// Fallback to basic sanitization
			return sanitizeFolderName(baseName);
		}
	}

	/**
	 * Validate a folder name and return user-friendly feedback
	 */
	static validateName(name: string, kind: NameKind = 'folder'): NameValidationResult {
		return validatePortableName(name, kind);
	}

	/**
	 * Extract file name from path
	 */
	private static extractFileName(path: string): string {
		const pathSeparator = path.includes('\\') ? '\\' : '/';
		const lastSeparatorIndex = path.lastIndexOf(pathSeparator);
		return path.substring(lastSeparatorIndex + 1);
	}
}

// Export convenience functions - use atomic method by default
export const renameFolder = FileOperationsService.renameFolderAtomic;
export const renameItem = FileOperationsService.renameItem; // Legacy support
export const batchRename = FileOperationsService.batchRename;
export const isNameAvailable = FileOperationsService.isNameAvailable;
export const generateUniqueName = FileOperationsService.generateUniqueName;
export const validateName = FileOperationsService.validateName;

export type ValidationResult = NameValidationResult;
export type {
	NameKind,
	NameIssue,
	NameIssueCode,
	NameIssueSeverity,
	NameValidationResult
} from '$lib/shared/namePolicy';
