import { z } from 'zod';
import { FolderStatus } from './folders.ts';
import { SkillStatus } from './skills.ts';

export const LibraryBackupFile = z.object({
  path: z.string().min(1).max(240),
  encoding: z.enum(['utf8', 'base64']),
  content: z.string(),
});
export type LibraryBackupFile = z.infer<typeof LibraryBackupFile>;

export const LibraryBackupFolder = z.object({
  slug: z.string().min(1).max(64),
  name: z.string().min(1).max(200),
  description: z.string().max(2000),
  status: FolderStatus.default('active'),
});
export type LibraryBackupFolder = z.infer<typeof LibraryBackupFolder>;

export const LibraryBackupSkill = z.object({
  slug: z.string().min(1).max(64),
  folder: z.string().min(1).max(64),
  status: SkillStatus.default('active'),
  files: z.array(LibraryBackupFile).min(1).max(500),
});
export type LibraryBackupSkill = z.infer<typeof LibraryBackupSkill>;

export const LibraryBackupSubagent = z.object({
  slug: z.string().min(1).max(64),
  folder: z.string().min(1).max(64),
  status: SkillStatus.default('active'),
  content: z.string().min(1),
});
export type LibraryBackupSubagent = z.infer<typeof LibraryBackupSubagent>;

export const LibraryBackupBundle = z.object({
  schemaVersion: z.literal(1),
  exportedAt: z.string(),
  folders: z.array(LibraryBackupFolder).max(200),
  skills: z.array(LibraryBackupSkill).max(1000),
  subagents: z.array(LibraryBackupSubagent).max(1000),
});
export type LibraryBackupBundle = z.infer<typeof LibraryBackupBundle>;

export const LibraryConflictPolicy = z.enum(['skip', 'overwrite']);
export type LibraryConflictPolicy = z.infer<typeof LibraryConflictPolicy>;

export const LibraryImportRequest = z.object({
  conflictPolicy: LibraryConflictPolicy.default('skip'),
  bundle: LibraryBackupBundle,
});
export type LibraryImportRequest = z.infer<typeof LibraryImportRequest>;

export const LibraryImportCategoryStats = z.object({
  created: z.number().int().nonnegative(),
  updated: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
});
export type LibraryImportCategoryStats = z.infer<typeof LibraryImportCategoryStats>;

export const LibraryImportResponse = z.object({
  folders: LibraryImportCategoryStats,
  skills: LibraryImportCategoryStats,
  subagents: LibraryImportCategoryStats,
  errors: z.array(z.string()),
});
export type LibraryImportResponse = z.infer<typeof LibraryImportResponse>;
