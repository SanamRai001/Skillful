import {
  ImportPluginsResponse,
  InvokePluginToolResponse,
  PluginEvent,
  PluginExportResponse,
  PluginsHubSnapshot,
  PluginView,
  type CreatePluginRequest,
  type ImportGitHubPluginRequest,
  type ImportPluginManifestRequest,
  type InstallTemplateRequest,
  type InvokePluginToolRequest,
  type UpdatePluginRequest,
} from '@skills/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { api } from './client.ts';

export const pluginQueryKeys = {
  all: ['plugins'] as const,
  hub: ['plugins', 'hub'] as const,
  detail: (slug: string) => ['plugins', 'detail', slug] as const,
  exportConfig: ['plugins', 'export'] as const,
};

export function usePluginsHub() {
  return useQuery({
    queryKey: pluginQueryKeys.hub,
    queryFn: () => api.get('/api/plugins/hub', PluginsHubSnapshot),
  });
}

export function usePluginsExport() {
  return useQuery({
    queryKey: pluginQueryKeys.exportConfig,
    queryFn: () => api.get('/api/plugins/export', PluginExportResponse),
  });
}

export type PluginStreamState = 'connecting' | 'live' | 'reconnecting';

export function usePluginEvents(enabled = true): PluginStreamState {
  const client = useQueryClient();
  const [state, setState] = useState<PluginStreamState>('connecting');

  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return undefined;
    const source = new EventSource('/api/plugins/events');

    const refresh = () => {
      setState('live');
      void client.invalidateQueries({ queryKey: pluginQueryKeys.hub });
      void client.invalidateQueries({ queryKey: pluginQueryKeys.exportConfig });
    };

    const onReady = () => {
      refresh();
    };

    const onPluginEvent = (evt: MessageEvent<string>) => {
      setState('live');
      try {
        const parsed = PluginEvent.safeParse(JSON.parse(evt.data));
        if (!parsed.success) return;
      } catch {
        return;
      }
      refresh();
    };

    const onError = () => {
      setState('reconnecting');
    };

    const eventNames = [
      'plugin.changed',
      'plugin.removed',
      'plugin.status',
      'plugin.log',
      'plugin.invoked',
    ];
    source.addEventListener('ready', onReady);
    source.addEventListener('error', onError);
    for (const name of eventNames) {
      source.addEventListener(name, onPluginEvent);
    }

    return () => {
      source.removeEventListener('ready', onReady);
      source.removeEventListener('error', onError);
      for (const name of eventNames) {
        source.removeEventListener(name, onPluginEvent);
      }
      source.close();
    };
  }, [client, enabled]);

  return state;
}

export function useCreatePlugin() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreatePluginRequest) => api.post('/api/plugins', body, PluginView),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: pluginQueryKeys.all });
    },
  });
}

export function useUpdatePlugin() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ slug, body }: { slug: string; body: UpdatePluginRequest }) =>
      api.put(`/api/plugins/${encodeURIComponent(slug)}`, body, PluginView),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: pluginQueryKeys.all });
    },
  });
}

export function useTogglePlugin() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ slug, enabled }: { slug: string; enabled: boolean }) =>
      api.post(`/api/plugins/${encodeURIComponent(slug)}/toggle`, { enabled }, PluginView),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: pluginQueryKeys.all });
    },
  });
}

export function useDeletePlugin() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (slug: string) =>
      api.delete(`/api/plugins/${encodeURIComponent(slug)}`, z.object({ deleted: z.string() })),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: pluginQueryKeys.all });
    },
  });
}

export function useSyncPlugin() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (slug: string) =>
      api.post(`/api/plugins/${encodeURIComponent(slug)}/sync`, {}, PluginView),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: pluginQueryKeys.all });
    },
  });
}

export function useInvokePluginTool() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ slug, body }: { slug: string; body: InvokePluginToolRequest }) =>
      api.post(
        `/api/plugins/${encodeURIComponent(slug)}/invoke`,
        body,
        InvokePluginToolResponse,
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: pluginQueryKeys.hub });
    },
  });
}

export function useInstallTemplate() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body?: InstallTemplateRequest }) =>
      api.post(`/api/plugins/templates/${encodeURIComponent(id)}/install`, body ?? {}, PluginView),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: pluginQueryKeys.all });
    },
  });
}

export function useImportManifest() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: ImportPluginManifestRequest) =>
      api.post('/api/plugins/import/manifest', body, ImportPluginsResponse),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: pluginQueryKeys.all });
    },
  });
}

export function useImportGitHubPlugin() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: ImportGitHubPluginRequest) =>
      api.post('/api/plugins/import/github', body, ImportPluginsResponse),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: pluginQueryKeys.all });
      void client.invalidateQueries({ queryKey: ['skills'] });
      void client.invalidateQueries({ queryKey: ['subagents'] });
    },
  });
}
