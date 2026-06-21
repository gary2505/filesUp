// 🔍 SEARCH: "sp template options" | "stored procedure template list"
// CRITICAL for next agent:
// 1) Shared source of truth for stored procedure template labels across the unified SP generator flows.
// 2) Keep ids stable — other panels use them as persisted/select values.
// 3) Do-not-break rule: labels must stay aligned with README/Now/SP-template.md.
export const SP_TEMPLATE_OPTIONS = [
	{ id: 'empty-procedure', label: 'Empty procedure' },
	{ id: 'read-data', label: 'Read data / SELECT' },
	{ id: 'insert-record', label: 'Insert record' },
	{ id: 'update-record', label: 'Update record' },
	{ id: 'delete-record', label: 'Delete record' },
	{ id: 'upsert-merge', label: 'Upsert / merge' },
	{ id: 'commit-rollback', label: 'COMMIT / ROLLBACK' },
	{ id: 'batch-processing', label: 'Batch Processing' },
	{ id: 'logging-audit', label: 'Logging / Audit' },
	{ id: 'validation-check', label: 'Validation / Check SP' },
	{ id: 'create-errorlog-table', label: 'Create ErrorLog Table' },
	{ id: 'cursor-iteration', label: 'CURSOR iteration' },
	{ id: 'report-procedure', label: 'Report procedure' },
	{ id: 'admin-maintenance', label: 'Admin maintenance' },
] as const;

export type SpTemplateId = (typeof SP_TEMPLATE_OPTIONS)[number]['id'];

// 🔍 SEARCH: "template purpose defaults" | "stored procedure short purpose"
// CRITICAL for next agent:
// 1) Shared short Purpose text for every SP template lives here so both SP editors stay aligned.
// 2) Keep copy short and user-facing because it flows directly into generated procedure headers.
// 3) Do-not-break rule: ids must exactly match SP_TEMPLATE_OPTIONS ids.
export const SP_TEMPLATE_PURPOSES: Record<SpTemplateId, string> = {
	'read-data': 'Read filtered data from a table.',
	'insert-record': 'Insert a new record into a table.',
	'update-record': 'Update an existing record by key.',
	'delete-record': 'Delete a record by key.',
	'upsert-merge': 'Insert or update a record in one step.',
	'commit-rollback': 'Run multi-step changes in one transaction.',
	'batch-processing': 'Update matching records in one batch.',
	'logging-audit': 'Insert an audit log entry.',
	'validation-check': 'Validate a record before DML operations.',
	'create-errorlog-table': 'Create dbo.ErrorLog if it does not already exist.',
	'cursor-iteration': 'Row-by-row processing for complex logic.',
	'report-procedure': 'Return report data with optional filters.',
	'admin-maintenance': 'Run table maintenance or admin tasks.',
	'empty-procedure': 'Start a blank stored procedure template.',
};

export function getSpTemplatePurpose(templateId: SpTemplateId | ''): string {
	if (!templateId) return '';
	return SP_TEMPLATE_PURPOSES[templateId] || '';
}
