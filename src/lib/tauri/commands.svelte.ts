import { invoke } from '$lib/tauri/ipc';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';

export const preventDefault = <T extends Event>(fn: (e: T) => void): ((e: T) => void) => {
	return (e: T) => {
		e.preventDefault();
		fn(e);
	};
};

export class GlobalState {
	private _state = $state({ name: '', greet: '' });

	constructor() {
		console.log('[GlobalState] Instance created');
	}

	get greet() {
		console.log('[GlobalState] greet getter called:', this._state.greet);
		return this._state.greet;
	}
	set greet(value: string) {
		console.log('[GlobalState] greet setter called with:', value);
		this._state.greet = value;
	}
	get name() {
		console.log('[GlobalState] name getter called:', this._state.name);
		return this._state.name;
	}
	set name(value: string) {
		console.log('[GlobalState] name setter called with:', value);
		this._state.name = value;
	}
	get nlen() {
		const length = this.name.length;
		console.log('[GlobalState] nlen getter called, length:', length);
		return length;
	}

	async submit() {
		console.log('[GlobalState] submit() called with name:', this.name);
		try {
			const result = await safeInvoke<string>(
				'greet',
				{ name: this.name },
				() => 'Error: greeting failed',
				new CancelToken()
			);
			console.log('[GlobalState] invoke result:', result);
			this.greet = result;
		} catch (error) {
			console.error('[GlobalState] invoke error:', error);
		}
	}

	reset() {
		console.log('[GlobalState] reset() called');
		this.name = '';
		this.greet = '';
		console.log('[GlobalState] reset complete');
	}
}
