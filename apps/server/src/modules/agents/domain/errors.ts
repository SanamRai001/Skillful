import { DomainError } from '../../../shared-kernel/index.ts';

export type AgentsErrorCode =
  | 'agent_not_found'
  | 'agent_exists'
  | 'invalid_agent'
  | 'invalid_slug'
  | 'invalid_workspace_path'
  | 'invalid_url'
  | 'terminal_not_found'
  | 'process_not_found'
  | 'browser_not_found'
  | 'session_limit_reached'
  | 'runtime_unavailable'
  | 'action_failed';

export class AgentsError extends DomainError {
  override readonly code: AgentsErrorCode;

  constructor(code: AgentsErrorCode, message: string) {
    super(code, message);
    this.name = 'AgentsError';
    this.code = code;
  }
}

export const agentNotFound = (slug: string) =>
  new AgentsError('agent_not_found', `agent profile "${slug}" not found`);

export const agentExists = (slug: string) =>
  new AgentsError('agent_exists', `agent profile "${slug}" already exists`);

export const invalidAgent = (message: string) => new AgentsError('invalid_agent', message);

export const invalidAgentSlug = (slug: string) =>
  new AgentsError('invalid_slug', `invalid agent slug "${slug}"`);

export const invalidWorkspacePath = (message: string) =>
  new AgentsError('invalid_workspace_path', message);

export const invalidBrowserUrl = (message: string) => new AgentsError('invalid_url', message);

export const terminalNotFound = (id: string) =>
  new AgentsError('terminal_not_found', `terminal session "${id}" not found`);

export const processNotFound = (id: string) =>
  new AgentsError('process_not_found', `background process "${id}" not found`);

export const browserNotFound = (id: string) =>
  new AgentsError('browser_not_found', `browser session "${id}" not found`);

export const sessionLimitReached = (kind: string, max: number) =>
  new AgentsError('session_limit_reached', `maximum ${max} active ${kind} sessions reached`);

export const runtimeUnavailable = (message: string) =>
  new AgentsError('runtime_unavailable', message);

export const actionFailed = (message: string) => new AgentsError('action_failed', message);
