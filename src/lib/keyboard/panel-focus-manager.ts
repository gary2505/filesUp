/**
 * Manages focus and keyboard navigation between panels (P1, P2, P3)
 * Handles Tab navigation and global keyboard shortcuts
 */

import type { NavigationController } from './navigation-core';
import { once } from '$lib/shared/once';

export interface PanelInfo {
	id: string;
	element: HTMLElement;
	navigation: NavigationController<any>;
	isVisible: boolean;
	canReceiveFocus?: () => boolean;
}

export interface FocusManagerOptions {
	onPanelFocusChange?: (fromPanelId: string | null, toPanelId: string) => void;
	onGlobalKeyCommand?: (command: string, panelId: string | null) => boolean;
}

export class PanelFocusManager {
	private panels = new Map<string, PanelInfo>();
	private activePanelId: string | null = null;
	private options: FocusManagerOptions;

	constructor(options: FocusManagerOptions = {}) {
		this.options = options;
		this.setupGlobalListenersOnce();
	}

	private setupGlobalListenersOnce = once(() => {
		this.setupGlobalListeners();
	});

	registerPanel(panel: PanelInfo): void {
		this.panels.set(panel.id, panel);

		// Set up focus event listeners
		panel.element.addEventListener('focusin', () => {
			this.setActivePanel(panel.id);
		});

		panel.element.addEventListener('focusout', (event) => {
			// Only lose focus if focus is moving outside the panel
			const relatedTarget = event.relatedTarget as HTMLElement;
			if (!relatedTarget || !panel.element.contains(relatedTarget)) {
				// Focus moved outside this panel
			}
		});

		// Auto-focus first panel if none active
		if (this.activePanelId === null && panel.isVisible && this.canReceiveFocus(panel)) {
			this.setActivePanel(panel.id);
		}
	}

	unregisterPanel(panelId: string): void {
		const panel = this.panels.get(panelId);
		if (panel) {
			if (this.activePanelId === panelId) {
				this.activePanelId = null;
				// Try to focus another visible panel
				this.focusNextAvailablePanel();
			}
			this.panels.delete(panelId);
		}
	}

	setActivePanel(panelId: string): void {
		const panel = this.panels.get(panelId);
		if (!panel || !this.canReceiveFocus(panel)) {
			return;
		}

		const previousPanelId = this.activePanelId;
		this.activePanelId = panelId;

		// Update visual focus states
		this.updatePanelFocusStates();

		// Notify about focus change
		if (this.options.onPanelFocusChange && previousPanelId !== panelId) {
			this.options.onPanelFocusChange(previousPanelId, panelId);
		}

		// Ensure the panel element has focus
		if (!panel.element.contains(document.activeElement)) {
			panel.element.focus();
		}
	}

	focusPanel(panelId: string): void {
		this.setActivePanel(panelId);
	}

	getActivePanel(): PanelInfo | null {
		return this.activePanelId ? this.panels.get(this.activePanelId) || null : null;
	}

	getActivePanelId(): string | null {
		return this.activePanelId;
	}

	// Tab navigation between panels
	handleTabNavigation(event: KeyboardEvent): boolean {
		if (event.key !== 'Tab') return false;

		const visiblePanels = this.getVisiblePanels();
		if (visiblePanels.length <= 1) return false;

		const currentIndex = this.activePanelId
			? visiblePanels.findIndex((p) => p.id === this.activePanelId)
			: -1;

		let nextIndex: number;
		if (event.shiftKey) {
			// Shift+Tab: go backwards
			nextIndex = currentIndex <= 0 ? visiblePanels.length - 1 : currentIndex - 1;
		} else {
			// Tab: go forwards
			nextIndex = currentIndex >= visiblePanels.length - 1 ? 0 : currentIndex + 1;
		}

		const nextPanel = visiblePanels[nextIndex];
		if (nextPanel) {
			this.setActivePanel(nextPanel.id);
			event.preventDefault();
			return true;
		}

		return false;
	}

	// Global keyboard shortcuts that work across all panels
	handleGlobalKeys(event: KeyboardEvent): boolean {
		const { key, ctrlKey, metaKey, altKey, shiftKey } = event;
		const ctrl = ctrlKey || metaKey;

		// Panel switching shortcuts
		if (ctrl && key >= '1' && key <= '3') {
			const panelNumber = parseInt(key);
			const panelIds = ['mypc', 'foldertree', 'fileview'];
			const targetPanelId = panelIds[panelNumber - 1];

			if (targetPanelId && this.panels.has(targetPanelId)) {
				this.setActivePanel(targetPanelId);
				event.preventDefault();
				return true;
			}
		}

		// Global commands
		const commands: Record<string, string> = {
			F5: 'refresh',
			F6: 'switchPanel',
			Escape: 'clearSelection'
		};

		if (ctrl) {
			Object.assign(commands, {
				n: 'newWindow',
				w: 'closeWindow',
				t: 'newTab',
				r: 'refresh',
				f: 'search',
				l: 'focusAddressBar'
			});
		}

		const command = commands[key];
		if (command) {
			if (this.options.onGlobalKeyCommand) {
				const handled = this.options.onGlobalKeyCommand(command, this.activePanelId);
				if (handled) {
					event.preventDefault();
					return true;
				}
			}
		}

		return false;
	}

	private async setupGlobalListeners(): Promise<void> {
		const { onDocument, DisposableBin } = await import('$lib/shared/eventRegistry');

		const bin = new DisposableBin();

		// Listen for global keydown events
		bin.add(
			onDocument(
				'keydown',
				(event) => {
					const keyEvent = event as KeyboardEvent;
					// Handle global keys first
					if (this.handleGlobalKeys(keyEvent)) {
						return;
					}

					// Handle tab navigation
					if (this.handleTabNavigation(keyEvent)) {
						return;
					}
				},
				{ ns: 'PanelFocusManager', capture: true }
			)
		); // Use capture phase to handle before individual panels

		// Listen for clicks outside panels to potentially clear focus
		bin.add(
			onDocument(
				'click',
				(event) => {
					const target = event.target as HTMLElement;
					let clickedInPanel = false;

					for (const panel of this.panels.values()) {
						if (panel.element.contains(target)) {
							clickedInPanel = true;
							this.setActivePanel(panel.id);
							break;
						}
					}

					if (!clickedInPanel) {
						// Clicked outside all panels - maintain current focus
						// This is debatable behavior, could clear focus instead
					}
				},
				{ ns: 'PanelFocusManager' }
			)
		);
	}

	private updatePanelFocusStates(): void {
		for (const [panelId, panel] of this.panels) {
			const isActive = panelId === this.activePanelId;
			panel.element.setAttribute('data-panel-focused', isActive.toString());

			// Update tabindex for keyboard navigation
			if (isActive) {
				panel.element.setAttribute('tabindex', '0');
			} else {
				panel.element.setAttribute('tabindex', '-1');
			}
		}
	}

	private canReceiveFocus(panel: PanelInfo): boolean {
		if (!panel.isVisible) return false;
		if (panel.canReceiveFocus) {
			return panel.canReceiveFocus();
		}
		return true;
	}

	private getVisiblePanels(): PanelInfo[] {
		return Array.from(this.panels.values())
			.filter((panel) => panel.isVisible && this.canReceiveFocus(panel))
			.sort((a, b) => {
				// Sort by panel order: mypc, foldertree, fileview
				const order = { mypc: 1, foldertree: 2, fileview: 3 };
				return (
					(order[a.id as keyof typeof order] || 99) - (order[b.id as keyof typeof order] || 99)
				);
			});
	}

	private focusNextAvailablePanel(): void {
		const visiblePanels = this.getVisiblePanels();
		if (visiblePanels.length > 0) {
			this.setActivePanel(visiblePanels[0].id);
		}
	}

	// Utility methods
	updatePanelVisibility(panelId: string, isVisible: boolean): void {
		const panel = this.panels.get(panelId);
		if (panel) {
			panel.isVisible = isVisible;

			if (!isVisible && this.activePanelId === panelId) {
				this.focusNextAvailablePanel();
			} else if (isVisible && this.activePanelId === null) {
				this.setActivePanel(panelId);
			}
		}
	}

	destroy(): void {
		// Clean up event listeners and references
		this.panels.clear();
		this.activePanelId = null;
	}
}

// Global instance for the application
export const panelFocusManager = new PanelFocusManager({
	onPanelFocusChange: (fromPanelId, toPanelId) => {
		console.debug(`Panel focus changed: ${fromPanelId} → ${toPanelId}`);

		// Dispatch custom event for other components to listen
		const event = new CustomEvent('panelFocusChange', {
			detail: { fromPanelId, toPanelId }
		});
		document.dispatchEvent(event);
	},

	onGlobalKeyCommand: (command, panelId) => {
		console.debug(`Global command: ${command} from panel ${panelId}`);

		// Dispatch custom event for command handling
		const event = new CustomEvent('globalKeyCommand', {
			detail: { command, panelId }
		});
		document.dispatchEvent(event);

		// Return false to let other handlers process the command
		return false;
	}
});
