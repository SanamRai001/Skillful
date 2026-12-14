import { DomainError } from '../../../shared-kernel/index.ts';

export type PluginsErrorCode =
  | 'invalid_plugin'
  | 'invalid_slug'
  | 'invalid_manifest'
  | 'invalid_url'
  | 'invalid_cwd'
  | 'plugin_not_found'
  | 'plugin_exists'
  | 'plugin_disabled'
  | 'template_not_found'
  | 'tool_not_found'
  | 'plugin_execution_failed'
  | 'plugin_sync_failed'
  | 'github_import_failed';

export class PluginsError extends DomainError {
  override readonly code: PluginsErrorCode;

  constructor(code: PluginsErrorCode, message: string) {
    super(code, message);
    this.name = 'PluginsError';
    this.code = code;
  }
}
