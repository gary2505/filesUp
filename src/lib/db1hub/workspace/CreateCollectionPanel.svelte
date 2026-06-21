<!--
FILE: src/lib/db1hub/workspace/CreateCollectionPanel.svelte
PURPOSE: MongoDB "Create Collection" P2 workspace tab.
         Replaces SQL "New Table" designer for MongoDB connections.
         Collection name required; all other options optional.
         Live sample document + db.createCollection() command preview.
-->
<script lang="ts">
	// 🔍 SEARCH: "CreateCollectionPanel" | "mongodb create collection tab" | "mongo new collection"
	// CRITICAL for next agent:
	// 1) Collection name is the ONLY required field — everything else is optional
	// 2) commandPreview is fully $derived — never set it directly
	// 3) Fields are a shape hint only — not enforced unless validation is enabled
	// 4) safeInvoke returns null on error — show createError, do NOT close tab
	// 5) timeseries options only show when collectionType === 'timeseries'
	// 6) capped options only show when collectionType === 'capped'
	// 7) validation JSON Schema is built from fields where required=true or rules are set

	import { safeInvoke } from '../system/ipc';

	// ── Types ────────────────────────────────────────────────────────────

	type CollectionType = 'standard' | 'timeseries' | 'capped';
	type ValidationMode = 'off' | 'warn' | 'error';
	type TimeGranularity = 'seconds' | 'minutes' | 'hours';
	type FieldType = 'string' | 'number' | 'int' | 'long' | 'decimal' | 'bool' | 'date' | 'object' | 'array' | 'objectId' | 'mixed';

	interface CollectionField {
		id: string;
		name: string;
		type: FieldType;
		required: boolean;
		uniqueIndex: boolean;
		allowNull: boolean;
		minLength: string;
		maxLength: string;
		pattern: string;
		description: string;
		sampleValue: string;
	}

	// ── Props ────────────────────────────────────────────────────────────

	interface Props {
		dbId: string;
		dbLabel?: string;
		onClose: () => void;
		onCreated: (collectionName: string) => void;
	}
	let { dbId, dbLabel = 'MongoDB', onClose, onCreated }: Props = $props();

	// ── State ────────────────────────────────────────────────────────────

	let collectionName = $state('');
	let selectedTemplate = $state('flexible');
	let fields = $state<CollectionField[]>([
		mkField({ name: '_id', type: 'objectId', required: false, sampleValue: 'ObjectId()' }),
	]);
	let selectedFieldIdx = $state<number | null>(null);
	let collectionType = $state<CollectionType>('standard');
	let validationMode = $state<ValidationMode>('off');

	// Time series options
	let tsTimeField = $state('timestamp');
	let tsMetaField = $state('metadata');
	let tsGranularity = $state<TimeGranularity>('seconds');
	let tsExpireAfterSeconds = $state('');

	// Capped options
	let cappedSizeMb = $state('10');
	let cappedMaxDocs = $state('');

	let createError = $state('');
	let submitting = $state(false);

	// ── Helpers ─────────────────────────────────────────────────────────

	function mkField(overrides: Partial<CollectionField> = {}): CollectionField {
		return {
			id: crypto.randomUUID(),
			name: '',
			type: 'string',
			required: false,
			uniqueIndex: false,
			allowNull: true,
			minLength: '',
			maxLength: '',
			pattern: '',
			description: '',
			sampleValue: '',
			...overrides,
		};
	}

	// ── Templates ────────────────────────────────────────────────────────
	// 🔍 SEARCH: "collection templates" — defines starter field sets per template

	const TEMPLATES: Record<string, { label: string; fields: Partial<CollectionField>[] }> = {
		flexible: {
			label: 'Flexible collection',
			fields: [],
		},
		customer: {
			label: 'Customer records',
			fields: [
				{ name: 'name',      type: 'string', required: true,  sampleValue: 'Jane Doe' },
				{ name: 'email',     type: 'string', required: false, sampleValue: 'jane@example.com' },
				{ name: 'phone',     type: 'string', required: false, sampleValue: '+1-555-0100' },
				{ name: 'createdAt', type: 'date',   required: false, sampleValue: '2026-04-29T12:00:00Z' },
			],
		},
		eventlog: {
			label: 'Event logs',
			fields: [
				{ name: 'type',      type: 'string', required: true,  sampleValue: 'user.login' },
				{ name: 'message',   type: 'string', required: false, sampleValue: 'User logged in' },
				{ name: 'level',     type: 'string', required: false, sampleValue: 'info' },
				{ name: 'createdAt', type: 'date',   required: false, sampleValue: '2026-04-29T12:00:00Z' },
				{ name: 'metadata',  type: 'object', required: false, sampleValue: '{}' },
			],
		},
		timeseries: {
			label: 'Time series events',
			fields: [
				{ name: 'timestamp', type: 'date',   required: true,  sampleValue: '2026-04-29T12:00:00Z' },
				{ name: 'metadata',  type: 'object', required: false, sampleValue: '{}' },
				{ name: 'value',     type: 'number', required: false, sampleValue: '42.0' },
			],
		},
		audit: {
			label: 'Audit history',
			fields: [
				{ name: 'action',     type: 'string', required: true,  sampleValue: 'UPDATE' },
				{ name: 'userId',     type: 'string', required: true,  sampleValue: 'user_123' },
				{ name: 'entityId',   type: 'string', required: false, sampleValue: 'entity_456' },
				{ name: 'entityType', type: 'string', required: false, sampleValue: 'order' },
				{ name: 'timestamp',  type: 'date',   required: true,  sampleValue: '2026-04-29T12:00:00Z' },
				{ name: 'details',    type: 'object', required: false, sampleValue: '{}' },
			],
		},
		empty: {
			label: 'Empty collection',
			fields: [],
		},
	};

	const TEMPLATE_ORDER = ['flexible', 'customer', 'eventlog', 'timeseries', 'audit', 'empty'];

	function applyTemplate(tplKey: string) {
		selectedTemplate = tplKey;
		const tpl = TEMPLATES[tplKey];
		if (!tpl) return;
		const idField = mkField({ name: '_id', type: 'objectId', required: false, sampleValue: 'ObjectId()' });
		if (tpl.fields.length === 0) {
			fields = [idField];
		} else {
			fields = [idField, ...tpl.fields.map((f) => mkField(f))];
		}
		selectedFieldIdx = null;
		// Auto-set timeseries type for timeseries template
		if (tplKey === 'timeseries') collectionType = 'timeseries';
	}

	// ── Field grid actions ───────────────────────────────────────────────

	function addField() {
		const newField = mkField();
		fields = [...fields, newField];
		selectedFieldIdx = fields.length - 1;
	}

	function removeField(idx: number) {
		if (fields[idx]?.name === '_id') return; // guard: _id is always present
		fields = fields.filter((_, i) => i !== idx);
		if (selectedFieldIdx !== null) {
			if (selectedFieldIdx === idx) selectedFieldIdx = null;
			else if (selectedFieldIdx > idx) selectedFieldIdx -= 1;
		}
	}

	function patchField<K extends keyof CollectionField>(idx: number, key: K, value: CollectionField[K]) {
		fields = fields.map((f, i) => (i === idx ? { ...f, [key]: value } : f));
	}

	const selectedField = $derived(selectedFieldIdx !== null ? fields[selectedFieldIdx] ?? null : null);
	const hasSelection  = $derived(selectedField !== null && selectedFieldIdx !== null);

	// ── Derived: command preview ─────────────────────────────────────────
	// 🔍 SEARCH: "collection command preview" — builds db.createCollection() JS string

	const commandPreview = $derived(buildCommandPreview());

	function buildCommandPreview(): string {
		const name = collectionName.trim() || '<collectionName>';

		// Collect non-_id fields for schema
		const schemaFields = fields.filter((f) => f.name && f.name !== '_id');
		const hasValidation = validationMode !== 'off' && schemaFields.length > 0;

		const opts: string[] = [];

		// Time series
		if (collectionType === 'timeseries') {
			const tsOpts: string[] = [];
			tsOpts.push(`    timeField: "${tsTimeField}"`);
			if (tsMetaField.trim()) tsOpts.push(`    metaField: "${tsMetaField}"`);
			tsOpts.push(`    granularity: "${tsGranularity}"`);
			if (tsExpireAfterSeconds.trim()) tsOpts.push(`    expireAfterSeconds: ${tsExpireAfterSeconds}`);
			opts.push(`  timeseries: {\n${tsOpts.join(',\n')}\n  }`);
		}

		// Capped
		if (collectionType === 'capped') {
			opts.push(`  capped: true`);
			const sizeBytes = (parseFloat(cappedSizeMb) || 10) * 1024 * 1024;
			opts.push(`  size: ${Math.round(sizeBytes)}`);
			if (cappedMaxDocs.trim()) opts.push(`  max: ${cappedMaxDocs}`);
		}

		// Validation
		if (hasValidation) {
			const required = schemaFields.filter((f) => f.required).map((f) => `"${f.name}"`);
			const props = schemaFields.map((f) => {
				const rules: string[] = [`bsonType: "${bsonType(f.type)}"`];
				if (f.minLength) rules.push(`minLength: ${f.minLength}`);
				if (f.maxLength) rules.push(`maxLength: ${f.maxLength}`);
				if (f.pattern)   rules.push(`pattern: "${f.pattern}"`);
				return `        ${f.name}: { ${rules.join(', ')} }`;
			});
			const schema: string[] = [
				`      bsonType: "object"`,
				...(required.length > 0 ? [`      required: [${required.join(', ')}]`] : []),
				`      properties: {\n${props.join(',\n')}\n      }`,
			];
			opts.push(`  validator: {\n    $jsonSchema: {\n${schema.join(',\n')}\n    }\n  }`);
			opts.push(`  validationAction: "${validationMode}"`);
		}

		if (opts.length === 0) return `db.createCollection("${name}")`;
		return `db.createCollection("${name}", {\n${opts.join(',\n')}\n})`;
	}

	function bsonType(t: FieldType): string {
		const MAP: Record<FieldType, string> = {
			string:   'string',
			number:   'double',
			int:      'int',
			long:     'long',
			decimal:  'decimal',
			bool:     'bool',
			date:     'date',
			object:   'object',
			array:    'array',
			objectId: 'objectId',
			mixed:    'mixed',
		};
		return MAP[t] ?? 'string';
	}

	// ── Derived: sample document ─────────────────────────────────────────
	// 🔍 SEARCH: "collection sample document" — JSON preview of a document

	const sampleDocument = $derived(buildSampleDocument());

	function buildSampleDocument(): string {
		const nonIdFields = fields.filter((f) => f.name && f.name !== '_id');
		const entries: string[] = ['  "_id": "ObjectId()"'];
		for (const f of nonIdFields) {
			const sample = f.sampleValue || defaultSample(f.type);
			const val = needsQuotes(f.type) ? `"${sample}"` : sample;
			entries.push(`  "${f.name}": ${val}`);
		}
		return `{\n${entries.join(',\n')}\n}`;
	}

	function defaultSample(t: FieldType): string {
		const MAP: Record<FieldType, string> = {
			string:   'value',
			number:   '42',
			int:      '1',
			long:     '1000000',
			decimal:  '3.14',
			bool:     'true',
			date:     '2026-04-29T12:00:00Z',
			object:   '{}',
			array:    '[]',
			objectId: 'ObjectId()',
			mixed:    'null',
		};
		return MAP[t] ?? 'null';
	}

	function needsQuotes(t: FieldType): boolean {
		return ['string', 'date', 'objectId'].includes(t);
	}

	// ── Validate + Submit ─────────────────────────────────────────────────
	// 🔍 SEARCH: "create collection submit" — calls db_create_collection backend command

	function validate(): string | null {
		const name = collectionName.trim();
		if (!name) return 'Collection name is required.';
		if (!/^[a-zA-Z_][a-zA-Z0-9_.$-]*$/.test(name)) return 'Collection name contains invalid characters.';
		if (name.startsWith('system.')) return 'Collection names starting with "system." are reserved.';
		return null;
	}

	async function submit() {
		if (submitting) return;
		createError = '';
		const err = validate();
		if (err) { createError = err; return; }

		submitting = true;
		try {
			const result = await safeInvoke<{ ok: boolean; error?: string }>(
				'db_create_collection',
				{
					connectionId: dbId,
					collectionName: collectionName.trim(),
					command: commandPreview,
				},
				() => ({ ok: false, error: 'Backend unavailable' }),
			);
			if (!result || !result.ok) {
				createError = result?.error ?? 'Failed to create collection.';
				return;
			}
			onCreated(collectionName.trim());
			onClose();
		} finally {
			submitting = false;
		}
	}

	const isDisabled = $derived(!!validate() || submitting);

	// ── Field type options ────────────────────────────────────────────────
	const FIELD_TYPES: { value: FieldType; label: string }[] = [
		{ value: 'string',   label: 'string' },
		{ value: 'number',   label: 'number' },
		{ value: 'int',      label: 'int' },
		{ value: 'long',     label: 'long' },
		{ value: 'decimal',  label: 'decimal128' },
		{ value: 'bool',     label: 'boolean' },
		{ value: 'date',     label: 'date' },
		{ value: 'object',   label: 'object' },
		{ value: 'array',    label: 'array' },
		{ value: 'objectId', label: 'objectId' },
		{ value: 'mixed',    label: 'mixed' },
	];
</script>

<!-- 🔍 SEARCH: "create collection panel root" -->
<div class="flex flex-col h-full overflow-hidden bg-base-100">

	<!-- ── Header ──────────────────────────────────────────────────────── -->
	<div class="flex items-center justify-between px-5 py-3 border-b border-base-300 shrink-0">
		<div>
			<h2 class="text-sm font-semibold">Create Collection</h2>
			<p class="text-xs opacity-50 mt-0.5">{dbLabel}</p>
		</div>
		<span class="text-xs opacity-40">MongoDB</span>
	</div>

	<!-- ── Scrollable body ──────────────────────────────────────────────── -->
	<div class="flex-1 overflow-y-auto px-5 py-4 space-y-4">

		<!-- ── Identity panel ──────────────────────────────────────────── -->
		<div class="border border-base-300 rounded-lg p-4 space-y-3">
			<div class="grid grid-cols-2 gap-3">
				<label class="form-control">
					<span class="label-text text-xs mb-1">Collection name <span class="text-error">*</span></span>
					<input
						class="input input-sm input-bordered w-full"
						type="text"
						placeholder="customers"
						bind:value={collectionName}
						oninput={() => { if (createError) createError = ''; }}
					/>
				</label>

				<label class="form-control">
					<span class="label-text text-xs mb-1">Template</span>
					<select
						class="select select-sm select-bordered w-full"
						value={selectedTemplate}
						onchange={(e) => applyTemplate(e.currentTarget.value)}
					>
						{#each TEMPLATE_ORDER as key}
							<option value={key}>{TEMPLATES[key].label}</option>
						{/each}
					</select>
				</label>
			</div>

			{#if createError}
				<p class="text-error text-xs">{createError}</p>
			{/if}

			<p class="text-xs opacity-40">Fields are optional unless validation is enabled.</p>
		</div>

		<!-- ── Fields / Shape + Field Details ─────────────────────────── -->
		<div class="grid grid-cols-[1fr_260px] gap-3">

			<!-- Left: field grid -->
			<div class="border border-base-300 rounded-lg overflow-hidden">
				<div class="bg-base-200 px-3 py-2 flex items-center justify-between">
					<span class="text-xs font-medium">Fields / Shape</span>
					<button
						type="button"
						class="btn btn-ghost btn-xs text-xs"
						onclick={addField}
					>
						+ Field
					</button>
				</div>

				<div class="overflow-x-auto">
					<table class="table table-xs w-full">
						<thead>
							<tr class="bg-base-100">
								<th class="text-xs font-medium w-6">#</th>
								<th class="text-xs font-medium">Field</th>
								<th class="text-xs font-medium">Type</th>
								<th class="text-xs font-medium w-16">Required</th>
								<th class="w-8"></th>
							</tr>
						</thead>
						<tbody>
							{#each fields as field, i}
								<tr
									class="cursor-pointer"
									class:bg-primary={selectedFieldIdx === i}
									class:text-primary-content={selectedFieldIdx === i}
									onclick={() => selectedFieldIdx = i}
								>
									<td class="opacity-40 text-xs">{i + 1}</td>
									<td>
										{#if field.name === '_id'}
											<span class="font-mono text-xs opacity-60">_id</span>
										{:else}
											<input
												class="input input-xs input-ghost w-full font-mono"
												class:input-bordered={selectedFieldIdx !== i}
												type="text"
												placeholder="fieldName"
												value={field.name}
												oninput={(e) => patchField(i, 'name', e.currentTarget.value)}
												onclick={(e) => e.stopPropagation()}
											/>
										{/if}
									</td>
									<td>
										{#if field.name === '_id'}
											<span class="font-mono text-xs opacity-50">objectId</span>
										{:else}
											<select
												class="select select-xs select-ghost w-full font-mono"
												class:select-bordered={selectedFieldIdx !== i}
												value={field.type}
												onchange={(e) => patchField(i, 'type', e.currentTarget.value as FieldType)}
												onclick={(e) => e.stopPropagation()}
											>
												{#each FIELD_TYPES as ft}
													<option value={ft.value}>{ft.label}</option>
												{/each}
											</select>
										{/if}
									</td>
									<td class="text-center">
										{#if field.name === '_id'}
											<span class="text-xs opacity-40">Auto</span>
										{:else}
											<input
												type="checkbox"
												class="checkbox checkbox-xs"
												checked={field.required}
												onchange={(e) => patchField(i, 'required', e.currentTarget.checked)}
												onclick={(e) => e.stopPropagation()}
											/>
										{/if}
									</td>
									<td>
										{#if field.name !== '_id'}
											<button
												type="button"
												class="btn btn-ghost btn-xs opacity-30 hover:opacity-100 hover:text-error"
												onclick={(e) => { e.stopPropagation(); removeField(i); }}
												aria-label="Remove field"
											>✕</button>
										{/if}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>

			<!-- Right: field details -->
			<div class="border border-base-300 rounded-lg overflow-hidden">
				<div class="bg-base-200 px-3 py-2">
					<span class="text-xs font-medium">Field Details</span>
				</div>

				{#if hasSelection && selectedField && selectedFieldIdx !== null && selectedField.name !== '_id'}
					<div class="p-3 space-y-3">
						<label class="form-control">
							<span class="label-text text-xs mb-1">Name</span>
							<input
								class="input input-sm input-bordered w-full font-mono"
								type="text"
								value={selectedField.name}
								oninput={(e) => patchField(selectedFieldIdx!, 'name', e.currentTarget.value)}
							/>
						</label>

						<label class="form-control">
							<span class="label-text text-xs mb-1">Type</span>
							<select
								class="select select-sm select-bordered w-full"
								value={selectedField.type}
								onchange={(e) => patchField(selectedFieldIdx!, 'type', e.currentTarget.value as FieldType)}
							>
								{#each FIELD_TYPES as ft}
									<option value={ft.value}>{ft.label}</option>
								{/each}
							</select>
						</label>

						<div class="space-y-1.5">
							<label class="flex items-center gap-2 cursor-pointer">
								<input
									type="checkbox"
									class="checkbox checkbox-xs"
									checked={selectedField.required}
									onchange={(e) => patchField(selectedFieldIdx!, 'required', e.currentTarget.checked)}
								/>
								<span class="label-text text-xs">Required</span>
							</label>
							<label class="flex items-center gap-2 cursor-pointer">
								<input
									type="checkbox"
									class="checkbox checkbox-xs"
									checked={selectedField.uniqueIndex}
									onchange={(e) => patchField(selectedFieldIdx!, 'uniqueIndex', e.currentTarget.checked)}
								/>
								<span class="label-text text-xs">Unique index</span>
							</label>
							<label class="flex items-center gap-2 cursor-pointer">
								<input
									type="checkbox"
									class="checkbox checkbox-xs"
									checked={selectedField.allowNull}
									onchange={(e) => patchField(selectedFieldIdx!, 'allowNull', e.currentTarget.checked)}
								/>
								<span class="label-text text-xs">Allow null</span>
							</label>
						</div>

						{#if selectedField.type === 'string'}
							<div class="grid grid-cols-2 gap-2">
								<label class="form-control">
									<span class="label-text text-xs mb-1">Min length</span>
									<input
										class="input input-xs input-bordered w-full"
										type="number"
										min="0"
										value={selectedField.minLength}
										oninput={(e) => patchField(selectedFieldIdx!, 'minLength', e.currentTarget.value)}
										placeholder="—"
									/>
								</label>
								<label class="form-control">
									<span class="label-text text-xs mb-1">Max length</span>
									<input
										class="input input-xs input-bordered w-full"
										type="number"
										min="0"
										value={selectedField.maxLength}
										oninput={(e) => patchField(selectedFieldIdx!, 'maxLength', e.currentTarget.value)}
										placeholder="—"
									/>
								</label>
							</div>
							<label class="form-control">
								<span class="label-text text-xs mb-1">Pattern (regex)</span>
								<input
									class="input input-xs input-bordered w-full font-mono"
									type="text"
									value={selectedField.pattern}
									oninput={(e) => patchField(selectedFieldIdx!, 'pattern', e.currentTarget.value)}
									placeholder="^[a-z]+$"
								/>
							</label>
						{/if}

						<label class="form-control">
							<span class="label-text text-xs mb-1">Description</span>
							<input
								class="input input-xs input-bordered w-full"
								type="text"
								value={selectedField.description}
								oninput={(e) => patchField(selectedFieldIdx!, 'description', e.currentTarget.value)}
								placeholder="Optional note"
							/>
						</label>
					</div>
				{:else if hasSelection && selectedField?.name === '_id'}
					<div class="p-3 text-xs opacity-50">_id is managed automatically by MongoDB.</div>
				{:else}
					<div class="p-3 text-xs opacity-40">Select a field to edit its details.</div>
				{/if}
			</div>
		</div>

		<!-- ── Collection Options ──────────────────────────────────────── -->
		<div class="border border-base-300 rounded-lg p-4 space-y-3">
			<p class="text-xs font-medium">Collection Options</p>

			<!-- Type selector -->
			<div class="flex flex-col gap-1.5">
				<span class="text-xs opacity-60">Type</span>
				<div class="flex gap-4 text-sm">
					{#each [['standard','Standard collection'],['timeseries','Time series collection'],['capped','Capped collection']] as [val, lbl]}
						<label class="flex items-center gap-2 cursor-pointer">
							<input
								type="radio"
								class="radio radio-xs"
								name="collection-type"
								value={val}
								checked={collectionType === val}
								onchange={() => { collectionType = val as CollectionType; }}
							/>
							<span class="text-xs">{lbl}</span>
						</label>
					{/each}
				</div>
			</div>

			<!-- Time series sub-options -->
			{#if collectionType === 'timeseries'}
				<div class="border border-base-300 rounded-md p-3 space-y-3 bg-base-50">
					<div class="grid grid-cols-2 gap-3">
						<label class="form-control">
							<span class="label-text text-xs mb-1">Time field <span class="text-error">*</span></span>
							<input class="input input-sm input-bordered w-full" type="text" bind:value={tsTimeField} placeholder="timestamp" />
						</label>
						<label class="form-control">
							<span class="label-text text-xs mb-1">Metadata field</span>
							<input class="input input-sm input-bordered w-full" type="text" bind:value={tsMetaField} placeholder="metadata" />
						</label>
						<label class="form-control">
							<span class="label-text text-xs mb-1">Granularity</span>
							<select class="select select-sm select-bordered w-full" bind:value={tsGranularity}>
								<option value="seconds">Seconds</option>
								<option value="minutes">Minutes</option>
								<option value="hours">Hours</option>
							</select>
						</label>
						<label class="form-control">
							<span class="label-text text-xs mb-1">Expire after (sec)</span>
							<input class="input input-sm input-bordered w-full" type="number" min="0" bind:value={tsExpireAfterSeconds} placeholder="optional" />
						</label>
					</div>
				</div>
			{/if}

			<!-- Capped sub-options -->
			{#if collectionType === 'capped'}
				<div class="border border-base-300 rounded-md p-3 space-y-3 bg-base-50">
					<div class="grid grid-cols-2 gap-3">
						<label class="form-control">
							<span class="label-text text-xs mb-1">Max size (MB) <span class="text-error">*</span></span>
							<input class="input input-sm input-bordered w-full" type="number" min="1" bind:value={cappedSizeMb} placeholder="10" />
						</label>
						<label class="form-control">
							<span class="label-text text-xs mb-1">Max documents</span>
							<input class="input input-sm input-bordered w-full" type="number" min="1" bind:value={cappedMaxDocs} placeholder="optional" />
						</label>
					</div>
				</div>
			{/if}

			<!-- Validation -->
			<div class="flex items-center gap-3">
				<span class="text-xs opacity-60">Validation</span>
				<select class="select select-sm select-bordered" bind:value={validationMode}>
					<option value="off">Off</option>
					<option value="warn">Warn only</option>
					<option value="error">Block invalid documents</option>
				</select>
				{#if validationMode !== 'off'}
					<span class="text-xs opacity-50">Applies to fields with Required / pattern rules above</span>
				{/if}
			</div>
		</div>

		<!-- ── Preview panel ───────────────────────────────────────────── -->
		<div class="grid grid-cols-2 gap-3">
			<!-- Sample document -->
			<div class="border border-base-300 rounded-lg overflow-hidden">
				<div class="bg-base-200 px-3 py-2">
					<span class="text-xs font-medium">Sample Document</span>
				</div>
				<pre class="p-3 text-xs font-mono bg-base-100 overflow-x-auto text-base-content whitespace-pre-wrap">{sampleDocument}</pre>
			</div>

			<!-- Command preview -->
			<div class="border border-base-300 rounded-lg overflow-hidden">
				<div class="bg-base-200 px-3 py-2">
					<span class="text-xs font-medium">Command Preview</span>
				</div>
				<pre class="p-3 text-xs font-mono bg-base-100 overflow-x-auto text-base-content whitespace-pre-wrap">{commandPreview}</pre>
			</div>
		</div>

	</div>

	<!-- ── Footer ──────────────────────────────────────────────────────── -->
	<div class="shrink-0 border-t border-base-300 px-5 py-3 flex items-center justify-between">
		<p class="text-xs opacity-40">
			Only collection name is required. All other options are optional.
		</p>
		<div class="flex gap-2">
			<button type="button" class="btn btn-ghost btn-sm" onclick={onClose}>Cancel</button>
			<button
				type="button"
				class="btn btn-primary btn-sm"
				disabled={isDisabled}
				onclick={submit}
			>
				{#if submitting}
					<span class="loading loading-spinner loading-xs"></span> Creating…
				{:else}
					Create Collection
				{/if}
			</button>
		</div>
	</div>
</div>
