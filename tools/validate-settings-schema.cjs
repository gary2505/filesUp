#!/usr/bin/env node
/**
 * Settings Schema Validator
 *
 * Validates that all settings keys in settings_group.json match
 * the Settings type in tauri/settings.ts (single source of truth)
 *
 * Run: node tools/validate-settings-schema.js
 */

const fs = require('fs');
const path = require('path');

// Paths
const SETTINGS_JSON_PATH = path.join(__dirname, '../src/lib/features/settings/settings_group.json');
const SETTINGS_TS_PATH = path.join(__dirname, '../src/lib/features/settings/settings.ts');

console.log('🔍 Validating settings schema...\n');

// 1. Load settings_group.json
let settingsConfig;
try {
	const jsonContent = fs.readFileSync(SETTINGS_JSON_PATH, 'utf-8');
	settingsConfig = JSON.parse(jsonContent);
	console.log('✓ Loaded settings_group.json');
} catch (error) {
	console.error('✗ Failed to load settings_group.json:', error.message);
	process.exit(1);
}

// 2. Extract all setting keys from JSON
// Skip non-configurable UI controls (buttons, links, labels)
const SKIP_TYPES = new Set(['button', 'label', 'link', 'divider', 'text']);
const jsonKeys = new Set();
for (const group of settingsConfig.settingsGroups) {
	for (const setting of group.settings || []) {
		if (!SKIP_TYPES.has(setting.type)) {
			jsonKeys.add(setting.key);
		}
	}
}
console.log(`✓ Found ${jsonKeys.size} setting keys in JSON`);

// 3. Load and parse settings.ts to extract defaultSettings object
let tsContent;
try {
	tsContent = fs.readFileSync(SETTINGS_TS_PATH, 'utf-8');
	console.log('✓ Loaded settings.ts');
} catch (error) {
	console.error('✗ Failed to load settings.ts:', error.message);
	process.exit(1);
}

// Extract defaultSettings object (simple regex-based extraction)
const defaultSettingsMatch = tsContent.match(
	/export const defaultSettings[^=]*=\s*(\{[\s\S]*?\n\});/
);
if (!defaultSettingsMatch) {
	console.error('✗ Could not find defaultSettings export in settings.ts');
	process.exit(1);
}

// Parse defaultSettings (eval in isolated scope - safe for build scripts only)
let defaultSettings;
try {
	// Remove TypeScript syntax and evaluate as JS object
	const objStr = defaultSettingsMatch[1]
		.replace(/\/\*[\s\S]*?\*\//g, '') // Remove block comments
		.replace(/\/\/.*/g, '') // Remove line comments
		.replace(/,(\s*[}\]])/g, '$1'); // Remove trailing commas

	defaultSettings = eval(`(${objStr})`);
	console.log('✓ Parsed defaultSettings from TypeScript');
} catch (error) {
	console.error('✗ Failed to parse defaultSettings:', error.message);
	process.exit(1);
}

// 4. Extract all keys from defaultSettings (including nested)
function extractKeys(obj, prefix = '') {
	const keys = [];
	for (const key in obj) {
		const fullKey = prefix ? `${prefix}.${key}` : key;
		if (obj[key] && typeof obj[key] === 'object' && !Array.isArray(obj[key])) {
			keys.push(...extractKeys(obj[key], fullKey));
		} else {
			keys.push(fullKey);
		}
	}
	return keys;
}

const tsKeys = new Set(extractKeys(defaultSettings));
console.log(`✓ Found ${tsKeys.size} setting keys in TypeScript\n`);

// 5. Validate: All JSON keys must exist in TS
const errors = [];
const warnings = [];

for (const jsonKey of jsonKeys) {
	if (!tsKeys.has(jsonKey)) {
		errors.push(`Missing in settings.ts: "${jsonKey}"`);
	}
}

// 6. Check for keys in TS that are not in JSON (might be intentional)
for (const tsKey of tsKeys) {
	if (!jsonKeys.has(tsKey)) {
		warnings.push(`Not in settings_group.json: "${tsKey}" (no UI for this setting)`);
	}
}

// 7. Validate: No "default" fields in JSON
let hasDefaultFields = false;
for (const group of settingsConfig.settingsGroups) {
	for (const setting of group.settings || []) {
		if ('default' in setting) {
			errors.push(`"${setting.key}" has "default" field in JSON (should only be in settings.ts)`);
			hasDefaultFields = true;
		}
	}
}

// 8. Report results
console.log('═'.repeat(60));
console.log('VALIDATION RESULTS');
console.log('═'.repeat(60));

if (errors.length === 0 && warnings.length === 0) {
	console.log('\n✅ All checks passed!\n');
	console.log('  - All JSON keys exist in settings.ts');
	console.log('  - No "default" fields in JSON');
	console.log('  - Single source of truth: settings.ts ✓\n');
	process.exit(0);
}

if (errors.length > 0) {
	console.log('\n❌ ERRORS:\n');
	errors.forEach((err) => console.log(`  • ${err}`));
}

if (warnings.length > 0) {
	console.log('\n⚠️  WARNINGS:\n');
	warnings.forEach((warn) => console.log(`  • ${warn}`));
}

console.log('\n' + '═'.repeat(60) + '\n');

if (errors.length > 0) {
	console.error(`❌ Validation failed with ${errors.length} error(s)`);
	process.exit(1);
} else {
	console.log(`✅ Validation passed with ${warnings.length} warning(s)`);
	process.exit(0);
}
