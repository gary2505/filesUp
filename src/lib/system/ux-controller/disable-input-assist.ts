// 🔍 SEARCH: "disableInputAssist" | "disable saved info popup" | "WebView2 autofill off"
// CRITICAL for next agent:
// 1) Applied once at app root — covers all inputs/textareas created by any descendant component.
// 2) MutationObserver re-applies attributes whenever new nodes are added (dynamic columns, popups, etc.).
// 3) Password fields are intentionally skipped — they keep type="password" browser behaviour.
// 4) The empty <datalist id="db1hub-autocomplete-off"> trick reinforces the list="" attribute on non-password inputs,
//    which helps suppress the Edge/WebView2 "Saved info" dropdown even when autocomplete="off" is ignored.

export function disableInputAssist(node: HTMLElement) {
	const apply = () => {
		const fields = node.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
			'input:not([type="password"]), textarea'
		);
		for (const el of fields) {
			el.setAttribute('autocomplete', 'off');
			el.setAttribute('aria-autocomplete', 'none');
			el.setAttribute('autocorrect', 'off');
			el.setAttribute('autocapitalize', 'off');
			el.setAttribute('spellcheck', 'false');
			el.setAttribute('writingsuggestions', 'false');
			if (el instanceof HTMLInputElement) {
				el.setAttribute('list', 'db1hub-autocomplete-off');
			}
		}
	};

	apply();

	const observer = new MutationObserver(apply);
	observer.observe(node, { childList: true, subtree: true });

	return {
		destroy() {
			observer.disconnect();
		}
	};
}
