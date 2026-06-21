import { register, init, getLocaleFromNavigator, isLoading, locale, _ } from 'svelte-i18n';
import { get, derived, writable } from 'svelte/store';
import meta from './_meta.json';
import { createDebugLogger } from '$lib/system/logging/unified-logger';
import { llog } from '$lib/system/logging/llog';
import { Request } from '$lib/system/async/request';
import { getSetting, setSetting } from '$lib/features/settings/settings';

const logger = createDebugLogger('i18n');
const request = new Request();

logger.debug('i18n', 'init', 'Initializing internationalization...');

// Language metadata store
export const languagesMeta = writable(meta.languages);
export const currentLanguageMeta = derived([locale, languagesMeta], ([$locale, $languages]) => {
	return (
		$languages.find((lang) => lang.code === $locale) || $languages.find((lang) => lang.default)
	);
});

// Lazy register all available locales
const loadedLocales = new Set<string>();
const _supportedLanguageCodes = new Set(meta.languages.map((lang) => lang.code));

// 🔍 SEARCH: "normalizeLanguageCode" - validates and maps a raw lang string to a known locale code.
function normalizeLanguageCode(input: string | null | undefined): string | null {
	if (!input) return null;
	const trimmed = input.trim();
	if (!trimmed) return null;
	if (_supportedLanguageCodes.has(trimmed)) return trimmed;
	const baseLocale = trimmed.split('-')[0];
	return _supportedLanguageCodes.has(baseLocale) ? baseLocale : null;
}
// CRITICAL for next agent:
// `lang` → `language` one-time migration is handled in runMigrationV1() (settings-store.ts).
// Do NOT add localStorage access here — feature code must only use getSetting/setSetting.

async function registerLocale(code: string) {
	if (!code) {
		logger.warn(
			'i18n',
			'register',
			'registerLocale called without a locale code, defaulting to en'
		);
		code = 'en';
	}

	if (loadedLocales.has(code)) {
		logger.debug('i18n', 'register', `Locale ${code} already registered, skipping`);
		return;
	}

	// Map browser locale codes to our available locales
	const availableLocales = meta.languages.map((lang) => lang.code);
	let actualCode = code;

	if (!availableLocales.includes(actualCode)) {
		// Try to match the base language (e.g., en-US -> en)
		const baseLocale = actualCode.split('-')[0];
		if (availableLocales.includes(baseLocale)) {
			actualCode = baseLocale;
			logger.debug('i18n', 'register', `Mapped ${code} to available locale: ${actualCode}`);
		} else {
			actualCode = 'en'; // Fallback to English
			logger.debug('i18n', 'register', `No match for ${code}, using fallback: ${actualCode}`);
		}
	}

	logger.debug('i18n', 'register', `Loading locale: ${actualCode}`);

	try {
		// Use Request framework for automatic retries and timeout handling
		await request.run(
			{
				opName: 'i18n.loadLocale' // Policy: 5s timeout, 2 retries
			},
			async () => {
				// Dynamic import with lazy loading
				const registerPromise = register(
					code,
					() => import(/* @vite-ignore */ `./${actualCode}.json`)
				);
				await registerPromise;
				loadedLocales.add(code);
				logger.debug(
					'i18n',
					'register',
					`Locale ${code} registered successfully with ${actualCode}.json`
				);
			}
		);
	} catch (error) {
		logger.warn('i18n', 'register', `Failed to load locale ${code} after retries:`, { error });

		// Fallback to English if the locale fails to load
		if (actualCode !== 'en') {
			try {
				await request.run(
					{
						opName: 'i18n.loadFallback' // Policy: 5s timeout, 1 retry
					},
					async () => {
						const fallbackPromise = register(code, () => import(/* @vite-ignore */ './en.json'));
						await fallbackPromise;
						loadedLocales.add(code);
						logger.debug(
							'i18n',
							'register',
							`Fallback: registered ${code} with English translations`
						);
					}
				);
			} catch (fallbackError) {
				logger.error('i18n', 'register', `Critical: Failed to load fallback locale for ${code}:`, {
					error: fallbackError
				});
				// Still mark as loaded to prevent infinite retries
				loadedLocales.add(code);
			}
		} else {
			// If even English fails, mark as loaded to prevent infinite retries
			logger.error('i18n', 'register', `Critical: Failed to load English locale`);
			loadedLocales.add(code);
		}
	}
}

// Register all locales from metadata - ONLY when needed
// Remove the eager loading loop that was causing all locales to load at startup
// for (const language of meta.languages) {
//   registerLocale(language.code);
// }

// Instead, only register the initial locale that we actually need
let initialLocale = 'en'; // Safe default

try {
	const browserLang = getLocaleFromNavigator();

	let detectedLocale = browserLang || 'en';

	// Map browser locale codes to our available locales
	// e.g., en-US, en-GB -> en
	const availableLocales = meta.languages.map((lang) => lang.code);
	if (!availableLocales.includes(detectedLocale)) {
		// Try to match the base language (e.g., en-US -> en)
		const baseLocale = detectedLocale.split('-')[0];
		if (availableLocales.includes(baseLocale)) {
			detectedLocale = baseLocale;
		} else {
			detectedLocale = 'en'; // Fallback to English
		}
	}

	initialLocale = detectedLocale;
	logger.debug('i18n', 'init', 'Initial locale determined:', { initialLocale });
} catch (error) {
	logger.warn('i18n', 'init', 'Failed to read language, using fallback:', {
		error
	});
	// Use browser locale or 'en' as fallback
	try {
		let browserLang = getLocaleFromNavigator() || 'en';

		// Map browser locale to available locale
		const availableLocales = meta.languages.map((lang) => lang.code);
		if (!availableLocales.includes(browserLang)) {
			const baseLocale = browserLang.split('-')[0];
			browserLang = availableLocales.includes(baseLocale) ? baseLocale : 'en';
		}

		initialLocale = browserLang;
	} catch (browserError) {
		logger.warn('i18n', 'init', 'Failed to get browser locale, using en:', { error: browserError });
		initialLocale = 'en';
	}
}

// Register only the initial locale and wait for it
async function initializeI18n() {
	try {
		await registerLocale(initialLocale);
		logger.debug('i18n', 'init', 'Initial locale registration completed');

		init({
			fallbackLocale: 'en',
			initialLocale: initialLocale,
			loadingDelay: 200,
			handleMissingMessage: (input) => {
				// input: { locale: string; id: string; } in svelte-i18n
				const key = (input as any).key || (input as any).id;
				if (import.meta.env.DEV)
					logger.warn('i18n', 'translate', `Missing translation: ${input.locale}/${key}`);
				return `🚨${key}`;
			}
		});

		// Wait for initial locale to be set
		const unsubscribe = locale.subscribe((currentLocale) => {
			if (currentLocale) {
				logger.debug('i18n', 'init', 'Initialization completed successfully with locale:', {
					currentLocale
				});
				unsubscribe();
			}
		});

		// 🔍 SEARCH: "i18n hydrate language from settings" - read canonical settings only; migration is in runMigrationV1.
		// CRITICAL for next agent: Never call localStorage here. getSetting reads from in-memory cache.
		void (async () => {
			try {
				const raw = await getSetting<string>('language', initialLocale);
				const persistedLang = normalizeLanguageCode(raw);
				llog('I18N', 'HYDRATE', persistedLang ?? 'null', `raw=${raw} current=${get(locale)}`);
				if (persistedLang && persistedLang !== get(locale)) {
					await registerLocale(persistedLang);
					locale.set(persistedLang);
					llog('I18N', 'HYDRATE_APPLIED', persistedLang, 'locale.set done');
				} else {
					llog('I18N', 'HYDRATE_SKIP', persistedLang ?? 'null', `already=${get(locale)}`);
				}
			} catch (persistedError) {
				logger.warn('i18n', 'init', 'Failed to hydrate persisted language', {
					error: persistedError
				});
			}
		})();
	} catch (error) {
		logger.error('i18n', 'init', 'Failed to initialize i18n system:', { error });
		// Try to initialize with minimal config as last resort
		try {
			init({
				fallbackLocale: 'en',
				initialLocale: 'en'
			});
			logger.debug('i18n', 'init', 'Fallback initialization completed');
		} catch (fallbackError) {
			logger.error('i18n', 'init', 'Critical: Even fallback initialization failed:', {
				error: fallbackError
			});
		}
	}
}

// Initialize the i18n system asynchronously
let initPromise: Promise<void> | null = null;

function getInitPromise(): Promise<void> {
	if (!initPromise) {
		initPromise = initializeI18n();
	}
	return initPromise;
}

// Start initialization immediately but don't block
getInitPromise().catch((err) => {
	logger.error('i18n', 'init', 'Background initialization failed:', { error: err });
});

/**
 * Imperative translation with key fallback
 */
export function tWithFallback(key: string) {
	try {
		const t = get(_);
		const value = t(key);
		// Return the key itself if translation is missing (marked with 🚨)
		return value && !value.startsWith('🚨') ? value : key;
	} catch (e) {
		logger.error('i18n', 'translate', 'Translation error for key:', { key, error: e });
		return key;
	}
}

/**
 * Reactive translation with key fallback for use in markup
 */
export const tFallback = derived(_, ($_) => (key: string, fallback?: string) => {
	const value = $_(key);
	return value && !value.startsWith('🚨') ? value : fallback || key;
});

export { isLoading, locale, _ };

/**
 * Promise that resolves when i18n is ready to use
 */
export const i18nReady = (async () => {
	try {
		// Wait for initialization to complete
		await getInitPromise();

		// Check if already ready after init
		if (get(locale) && !get(isLoading)) {
			logger.debug('i18n', 'ready', 'I18n ready immediately after init');
			return;
		}

		// Wait for locale to be set and loading to complete
		await new Promise<void>((resolve) => {
			let resolved = false;

			// Timeout to catch slow initialization
			const timeoutId = setTimeout(() => {
				if (!resolved) {
					logger.debug('i18n', 'ready', 'Timeout - proceeding with best effort locale');
					resolved = true;
					unsubscribe();
					unsubscribeLoading();
					resolve();
				}
			}, 2000);

			const unsubscribe = locale.subscribe((currentLocale) => {
				if (currentLocale && !get(isLoading) && !resolved) {
					logger.debug('i18n', 'ready', 'Locale loaded successfully', { locale: currentLocale });
					resolved = true;
					clearTimeout(timeoutId);
					unsubscribe();
					resolve();
				}
			});

			// Also listen to loading state changes
			const unsubscribeLoading = isLoading.subscribe((loading) => {
				if (!loading && get(locale) && !resolved) {
					logger.debug('i18n', 'ready', 'Loading complete', { locale: get(locale) });
					resolved = true;
					clearTimeout(timeoutId);
					unsubscribe();
					unsubscribeLoading();
					resolve();
				}
			});
		});
	} catch (error) {
		logger.error('i18n', 'ready', 'I18n initialization error (non-blocking)', { error });
		// Don't throw - allow app to continue with fallback
	}
})();

/**
 * Change language and persist to settings.ts
 */
export async function setLang(lang: string) {
	try {
		llog('I18N', 'SET_LANG_START', lang, `current=${get(locale)}`);
		await registerLocale(lang);

		locale.set(lang);
		llog('I18N', 'SET_LANG_LOCALE_SET', lang, 'locale.set done');

		try {
			await setSetting('language', lang);
			llog('I18N', 'SET_LANG_SAVED', lang, 'persisted to settings');
		} catch (settingsError) {
			llog('I18N', 'SET_LANG_SAVE_FAIL', lang, String(settingsError));
		}
	} catch (error) {
		llog('I18N', 'SET_LANG_FAIL', lang, String(error));
	}
}

/**
 * Get available languages from metadata
 */
export function getAvailableLanguages() {
	return meta.languages;
}

/**
 * Check if current language is RTL
 */
export const isRTL = derived(currentLanguageMeta, ($meta) => $meta?.rtl || false);
