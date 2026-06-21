/**
====================================================================
FILE: src/lib/db1hub/workspace/sp-template-shared.ts
LINES: ~180
USED BY: src/lib/db1hub/workspace/WorkspaceSpPanel.svelte
PURPOSE: Shared template fragments and shared parameter packs for the two MSSQL SP UIs. It centralizes the high-drift SQL/comment text so wording and status params stay aligned.
TRIGGER: Imported when either SP UI builds template headers, ErrorLog SQL, admin-maintenance CATCH blocks, or shared template parameter groups.
EVENT FLOW: SP UI component → sp-template-shared.ts helpers → local UI adapters → generated SQL / param rows
FUNCTIONS: getSharedParamGroup, buildSharedErrorLogTableLines, buildSharedAdminMaintenanceErrorLogCatchLines
CRITICAL:
- Keep wording here user-facing and aligned across both SP surfaces.
- This file only owns shared fragments/param packs; table-aware inference still belongs in the caller.
- Do-not-break rule: changing SQL here affects WorkspaceSpPanel.svelte generation behavior directly.
====================================================================
*/

// 🔍 SEARCH: "shared sp template fragments" | "errorlog shared wording"
// CRITICAL for next agent:
// 1) This file is the shared drift-control layer for WorkspaceSpPanel.svelte.
// 2) Only move logic here when both SP UIs can consume the exact same SQL fragment or param pack.
// 3) Do-not-break rule: table-aware SQL generation still belongs in the caller because the two UIs do not share the same runtime context.

export type SharedSpParamDirection = 'Input' | 'Output';

export interface SharedSpParamSpec {
	name: string;
	type: string;
	length?: string;
	precision?: string;
	scale?: string;
	direction?: SharedSpParamDirection;
	required?: boolean;
	defaultValue?: string;
	description?: string;
	sampleValue?: string;
}

export type SharedSpParamGroupId =
	| 'error-outputs'
	| 'insert-status'
	| 'rows-affected-status'
	| 'rows-deleted-status'
	| 'audit-status'
	| 'validation-status'
	| 'merge-status'
	| 'transaction-shared';

const SHARED_PARAM_GROUPS: Record<SharedSpParamGroupId, SharedSpParamSpec[]> = {
	'error-outputs': [
		{ name: '@ErrorNumber', type: 'INT', direction: 'Output', required: false, description: 'Error number on failure', sampleValue: '' },
		{ name: '@ErrorMessage', type: 'NVARCHAR', length: '4000', direction: 'Output', required: false, description: 'Error message on failure', sampleValue: '' },
	],
	'insert-status': [
		{ name: '@NewID', type: 'INT', direction: 'Output', required: false, description: 'Newly inserted ID', sampleValue: '' },
		{ name: '@ErrorNumber', type: 'INT', direction: 'Output', required: false, description: 'Error number on failure', sampleValue: '' },
		{ name: '@ErrorMessage', type: 'NVARCHAR', length: '4000', direction: 'Output', required: false, description: 'Error message on failure', sampleValue: '' },
	],
	'rows-affected-status': [
		{ name: '@RowsAffected', type: 'INT', direction: 'Output', required: false, description: 'Rows affected by the operation', sampleValue: '' },
		{ name: '@ErrorNumber', type: 'INT', direction: 'Output', required: false, description: 'Error number on failure', sampleValue: '' },
		{ name: '@ErrorMessage', type: 'NVARCHAR', length: '4000', direction: 'Output', required: false, description: 'Error message on failure', sampleValue: '' },
	],
	'rows-deleted-status': [
		{ name: '@RowsDeleted', type: 'INT', direction: 'Output', required: false, description: 'Rows deleted by the operation', sampleValue: '' },
		{ name: '@ErrorNumber', type: 'INT', direction: 'Output', required: false, description: 'Error number on failure', sampleValue: '' },
		{ name: '@ErrorMessage', type: 'NVARCHAR', length: '4000', direction: 'Output', required: false, description: 'Error message on failure', sampleValue: '' },
	],
	'audit-status': [
		{ name: '@NewAuditLogID', type: 'INT', direction: 'Output', required: false, description: 'New audit log ID', sampleValue: '' },
		{ name: '@ErrorNumber', type: 'INT', direction: 'Output', required: false, description: 'Error number on failure', sampleValue: '' },
		{ name: '@ErrorMessage', type: 'NVARCHAR', length: '4000', direction: 'Output', required: false, description: 'Error message on failure', sampleValue: '' },
	],
	'validation-status': [
		{ name: '@IsValid', type: 'BIT', direction: 'Output', required: false, description: '1 when the record passes validation', sampleValue: '' },
		{ name: '@ErrorNumber', type: 'INT', direction: 'Output', required: false, description: 'Error number on failure', sampleValue: '' },
		{ name: '@ErrorMessage', type: 'NVARCHAR', length: '4000', direction: 'Output', required: false, description: 'Error message on failure', sampleValue: '' },
	],
	'merge-status': [
		{ name: '@AffectedID', type: 'INT', direction: 'Output', required: false, description: 'Affected row ID', sampleValue: '' },
		{ name: '@Action', type: 'NVARCHAR', length: '10', direction: 'Output', required: false, description: 'MERGE action result', sampleValue: '' },
		{ name: '@ErrorNumber', type: 'INT', direction: 'Output', required: false, description: 'Error number on failure', sampleValue: '' },
		{ name: '@ErrorMessage', type: 'NVARCHAR', length: '4000', direction: 'Output', required: false, description: 'Error message on failure', sampleValue: '' },
	],
	'transaction-shared': [
		{ name: '@OtherValue', type: 'NVARCHAR', length: '100', direction: 'Input', required: true, description: 'Related update value', sampleValue: 'Updated atomically' },
		{ name: '@NewID', type: 'INT', direction: 'Output', required: false, description: 'Newly inserted ID', sampleValue: '' },
		{ name: '@RowsAffected', type: 'INT', direction: 'Output', required: false, description: 'Rows affected by the related update', sampleValue: '' },
		{ name: '@ErrorNumber', type: 'INT', direction: 'Output', required: false, description: 'Error number on failure', sampleValue: '' },
		{ name: '@ErrorMessage', type: 'NVARCHAR', length: '4000', direction: 'Output', required: false, description: 'Error message on failure', sampleValue: '' },
	],
};

// 🔍 SEARCH: "shared errorlog why lines" | "dbo errorlog why needed"
// CRITICAL for next agent:
// 1) These lines are injected into both SP UIs for the Create ErrorLog header text.
// 2) Keep this wording aligned with MSSQL help text.
// 3) Do-not-break rule: callers rely on line order for readable generated SQL headers.
export const ERRORLOG_WHY_COMMENT_LINES = [
	'-- WHY dbo.ErrorLog IS NEEDED:',
	'-- SQL Server system logs are for server-level events, not database logic failures.',
	'-- dbo.ErrorLog provides one central place to capture when, where, and why an error happened.',
	'-- Use TRY/CATCH in procedures, triggers, jobs, and maintenance scripts.',
	'-- In the CATCH block, insert the error details into dbo.ErrorLog.',
	'-- Without dbo.ErrorLog, database logic can fail with no trace,',
	'-- making debugging much harder.',
] as const;

const ERRORLOG_OPTIONAL_CATCH_COMMENT_LINES = [
	'-- dbo.ErrorLog is an optional shared table for centralized SQL/SP error logging.',
	'-- If you want this CATCH block to persist failures, create it once from the Create ErrorLog Table template.',
] as const;

export function getSharedParamGroup(groupId: SharedSpParamGroupId): SharedSpParamSpec[] {
	return SHARED_PARAM_GROUPS[groupId].map((spec) => ({ ...spec }));
}

export function buildSharedErrorLogTableLines(indent = ''): string[] {
	return [
		`${indent}IF NOT EXISTS (`,
		`${indent}    SELECT 1 FROM sys.tables WHERE name = 'ErrorLog' AND schema_id = SCHEMA_ID('dbo')`,
		`${indent})`,
		`${indent}BEGIN`,
		`${indent}    CREATE TABLE dbo.ErrorLog (`,
		`${indent}        ErrorID         INT IDENTITY(1,1) PRIMARY KEY,`,
		`${indent}        CorrelationID   UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID(),`,
		`${indent}        ErrorDate       DATETIME2 NOT NULL DEFAULT SYSDATETIME(),`,
		`${indent}        ObjectType      NVARCHAR(20) NOT NULL,`,
		`${indent}        ObjectName      NVARCHAR(64) NOT NULL,`,
		`${indent}        ErrorNumber     INT NULL,`,
		`${indent}        ErrorSeverity   INT NULL,`,
		`${indent}        ErrorState      INT NULL,`,
		`${indent}        ErrorLine       INT NULL,`,
		`${indent}        ErrorMessage    NVARCHAR(128) NULL,`,
		`${indent}        DatabaseName    NVARCHAR(128) NOT NULL DEFAULT DB_NAME(),`,
		`${indent}        UserName        NVARCHAR(128) NOT NULL DEFAULT SUSER_SNAME(),`,
		`${indent}        HostName        NVARCHAR(128) NOT NULL DEFAULT HOST_NAME(),`,
		`${indent}        AppName         NVARCHAR(128) NOT NULL DEFAULT APP_NAME(),`,
		`${indent}        AdditionalInfo  NVARCHAR(128) NULL`,
		`${indent}    );`,
		`${indent}END`,
	];
}

export function buildSharedAdminMaintenanceErrorLogCatchLines(indent = '', additionalInfo = 'ALTER INDEX ALL REBUILD failed'): string[] {
	const escapedAdditionalInfo = additionalInfo.replace(/'/g, "''");
	return [
		...ERRORLOG_OPTIONAL_CATCH_COMMENT_LINES.map((line) => `${indent}${line}`),
		`${indent}IF EXISTS (`,
		`${indent}    SELECT 1 FROM sys.tables WHERE name = 'ErrorLog' AND schema_id = SCHEMA_ID('dbo')`,
		`${indent})`,
		`${indent}BEGIN`,
		`${indent}    INSERT INTO dbo.ErrorLog`,
		`${indent}    (`,
		`${indent}        ObjectType,`,
		`${indent}        ObjectName,`,
		`${indent}        ErrorNumber,`,
		`${indent}        ErrorSeverity,`,
		`${indent}        ErrorState,`,
		`${indent}        ErrorLine,`,
		`${indent}        ErrorMessage,`,
		`${indent}        AdditionalInfo`,
		`${indent}    )`,
		`${indent}    VALUES`,
		`${indent}    (`,
		`${indent}        N'SP',`,
		`${indent}        LEFT(COALESCE(ERROR_PROCEDURE(), OBJECT_NAME(@@PROCID), N'UnknownProcedure'), 64),`,
		`${indent}        @ErrorNumber,`,
		`${indent}        ERROR_SEVERITY(),`,
		`${indent}        ERROR_STATE(),`,
		`${indent}        ERROR_LINE(),`,
		`${indent}        LEFT(@ErrorMessage, 128),`,
		`${indent}        N'${escapedAdditionalInfo}'`,
		`${indent}    );`,
		`${indent}END`,
	];
}