import {
  AgentEvent,
  AgentProfile,
  AgentsWorkspaceSnapshot,
  BackgroundProcessDetail,
  BrowserActionResponse,
  BrowserSessionDetail,
  ExecTerminalResponse,
  TerminalSessionDetail,
  type BrowserActionRequest,
  type BrowserNavigateRequest,
  type CreateAgentProfileRequest,
  type CreateBrowserRequest,
  type CreateTerminalRequest,
  type ExecTerminalRequest,
  type StartProcessRequest,
  type UpdateAgentProfileRequest,
} from '@skills/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from './client.ts';

export const agentQueryKeys = {
  all: ['agents'] as const,
  workspace: ['agents', 'workspace'] as const,
  terminal: (id: string) => ['agents', 'terminal', id] as const,
  process: (id: string) => ['agents', 'process', id] as const,
  browser: (id: string) => ['agents', 'browser', id] as const,
};

export function useAgentsWorkspace() {
  return useQuery({
    queryKey: agentQueryKeys.workspace,
    queryFn: () => api.get('/api/agents/workspace', AgentsWorkspaceSnapshot),
  });
}

export function useTerminalDetail(id: string | null) {
  return useQuery({
    queryKey: id ? agentQueryKeys.terminal(id) : ['agents', 'terminal', null],
    queryFn: () => api.get(`/api/agents/terminals/${encodeURIComponent(id ?? '')}`, TerminalSessionDetail),
    enabled: id !== null,
  });
}

export function useProcessDetail(id: string | null) {
  return useQuery({
    queryKey: id ? agentQueryKeys.process(id) : ['agents', 'process', null],
    queryFn: () =>
      api.get(`/api/agents/processes/${encodeURIComponent(id ?? '')}`, BackgroundProcessDetail),
    enabled: id !== null,
  });
}

export function useBrowserDetail(id: string | null) {
  return useQuery({
    queryKey: id ? agentQueryKeys.browser(id) : ['agents', 'browser', null],
    queryFn: () =>
      api.get(`/api/agents/browsers/${encodeURIComponent(id ?? '')}`, BrowserSessionDetail),
    enabled: id !== null,
  });
}

export type StreamConnectionState = 'connecting' | 'live' | 'reconnecting';

/**
 * Subscribes to `/api/agents/events` (SSE) so live MCP and background-process updates stream
 * straight into TanStack Query caches without polling.
 */
export function useAgentEvents(enabled = true): StreamConnectionState {
  const client = useQueryClient();
  const [state, setState] = useState<StreamConnectionState>('connecting');

  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return undefined;
    const source = new EventSource('/api/agents/events');

    const onReady = () => {
      setState('live');
      void client.invalidateQueries({ queryKey: agentQueryKeys.workspace });
    };

    const onAgent = (evt: MessageEvent<string>) => {
      setState('live');
      let raw: unknown;
      try {
        raw = JSON.parse(evt.data);
      } catch {
        return;
      }
      const parsed = AgentEvent.safeParse(raw);
      if (!parsed.success) return;
      const { type, id } = parsed.data;

      void client.invalidateQueries({ queryKey: agentQueryKeys.workspace });
      if (id && (type === 'terminal_updated' || type === 'terminal_closed')) {
        void client.invalidateQueries({ queryKey: agentQueryKeys.terminal(id) });
      } else if (id && (type === 'process_updated' || type === 'process_removed')) {
        void client.invalidateQueries({ queryKey: agentQueryKeys.process(id) });
      } else if (id && (type === 'browser_updated' || type === 'browser_closed')) {
        void client.invalidateQueries({ queryKey: agentQueryKeys.browser(id) });
      }
    };

    const onError = () => {
      setState('reconnecting');
    };

    source.addEventListener('ready', onReady);
    source.addEventListener('agent', onAgent);
    source.addEventListener('error', onError);

    return () => {
      source.removeEventListener('ready', onReady);
      source.removeEventListener('agent', onAgent);
      source.removeEventListener('error', onError);
      source.close();
    };
  }, [client, enabled]);

  return state;
}

// Profiles
export function useCreateAgentProfile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateAgentProfileRequest) =>
      api.post('/api/agents/profiles', body, AgentProfile),
    onSuccess: () => client.invalidateQueries({ queryKey: agentQueryKeys.workspace }),
  });
}

export function useUpdateAgentProfile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ slug, body }: { slug: string; body: UpdateAgentProfileRequest }) =>
      api.put(`/api/agents/profiles/${encodeURIComponent(slug)}`, body, AgentProfile),
    onSuccess: () => client.invalidateQueries({ queryKey: agentQueryKeys.workspace }),
  });
}

export function useDeleteAgentProfile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (slug: string) => api.delete(`/api/agents/profiles/${encodeURIComponent(slug)}`),
    onSuccess: () => client.invalidateQueries({ queryKey: agentQueryKeys.workspace }),
  });
}

// Terminals
export function useCreateTerminal() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateTerminalRequest) =>
      api.post('/api/agents/terminals', body, TerminalSessionDetail),
    onSuccess: (session) => {
      client.setQueryData(agentQueryKeys.terminal(session.id), session);
      return client.invalidateQueries({ queryKey: agentQueryKeys.workspace });
    },
  });
}

export function useExecTerminal() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: ExecTerminalRequest }) =>
      api.post(`/api/agents/terminals/${encodeURIComponent(id)}/exec`, body, ExecTerminalResponse),
    onSuccess: (res) =>
      Promise.all([
        client.invalidateQueries({ queryKey: agentQueryKeys.terminal(res.sessionId) }),
        client.invalidateQueries({ queryKey: agentQueryKeys.workspace }),
      ]),
  });
}

export function useClearTerminal() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post(`/api/agents/terminals/${encodeURIComponent(id)}/clear`, {}, TerminalSessionDetail),
    onSuccess: (session) => {
      client.setQueryData(agentQueryKeys.terminal(session.id), session);
      return client.invalidateQueries({ queryKey: agentQueryKeys.workspace });
    },
  });
}

export function useCloseTerminal() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/agents/terminals/${encodeURIComponent(id)}`),
    onSuccess: (_, id) => {
      client.removeQueries({ queryKey: agentQueryKeys.terminal(id) });
      return client.invalidateQueries({ queryKey: agentQueryKeys.workspace });
    },
  });
}

// Background processes
export function useStartProcess() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: StartProcessRequest) =>
      api.post('/api/agents/processes', body, BackgroundProcessDetail),
    onSuccess: (proc) => {
      client.setQueryData(agentQueryKeys.process(proc.id), proc);
      return client.invalidateQueries({ queryKey: agentQueryKeys.workspace });
    },
  });
}

export function useStopProcess() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post(`/api/agents/processes/${encodeURIComponent(id)}/stop`, {}, BackgroundProcessDetail),
    onSuccess: (proc) => {
      client.setQueryData(agentQueryKeys.process(proc.id), proc);
      return client.invalidateQueries({ queryKey: agentQueryKeys.workspace });
    },
  });
}

export function useRestartProcess() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post(
        `/api/agents/processes/${encodeURIComponent(id)}/restart`,
        {},
        BackgroundProcessDetail,
      ),
    onSuccess: (proc) => {
      client.setQueryData(agentQueryKeys.process(proc.id), proc);
      return client.invalidateQueries({ queryKey: agentQueryKeys.workspace });
    },
  });
}

export function useRemoveProcess() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/agents/processes/${encodeURIComponent(id)}`),
    onSuccess: (_, id) => {
      client.removeQueries({ queryKey: agentQueryKeys.process(id) });
      return client.invalidateQueries({ queryKey: agentQueryKeys.workspace });
    },
  });
}

// Browsers
export function useOpenBrowser() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateBrowserRequest) =>
      api.post('/api/agents/browsers', body, BrowserSessionDetail),
    onSuccess: (session) => {
      client.setQueryData(agentQueryKeys.browser(session.id), session);
      return client.invalidateQueries({ queryKey: agentQueryKeys.workspace });
    },
  });
}

export function useNavigateBrowser() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: BrowserNavigateRequest }) =>
      api.post(
        `/api/agents/browsers/${encodeURIComponent(id)}/navigate`,
        body,
        BrowserSessionDetail,
      ),
    onSuccess: (session) => {
      client.setQueryData(agentQueryKeys.browser(session.id), session);
      return client.invalidateQueries({ queryKey: agentQueryKeys.workspace });
    },
  });
}

export function useRunBrowserAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: BrowserActionRequest }) =>
      api.post(`/api/agents/browsers/${encodeURIComponent(id)}/action`, body, BrowserActionResponse),
    onSuccess: (res) => {
      client.setQueryData(agentQueryKeys.browser(res.session.id), res.session);
      return client.invalidateQueries({ queryKey: agentQueryKeys.workspace });
    },
  });
}

export function useCaptureBrowserScreenshot() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, fullPage }: { id: string; fullPage?: boolean }) =>
      api.post(
        `/api/agents/browsers/${encodeURIComponent(id)}/screenshot${fullPage ? '?fullPage=true' : ''}`,
        {},
        BrowserSessionDetail,
      ),
    onSuccess: (session) => {
      client.setQueryData(agentQueryKeys.browser(session.id), session);
      return client.invalidateQueries({ queryKey: agentQueryKeys.workspace });
    },
  });
}

export function useCloseBrowser() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/agents/browsers/${encodeURIComponent(id)}`),
    onSuccess: (_, id) => {
      client.removeQueries({ queryKey: agentQueryKeys.browser(id) });
      return client.invalidateQueries({ queryKey: agentQueryKeys.workspace });
    },
  });
}
