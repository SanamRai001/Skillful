import type { PluginEventBus, PluginEventPayload } from '../application/ports.ts';

export class InMemoryPluginEventBus implements PluginEventBus {
  private readonly listeners = new Set<(event: PluginEventPayload) => void>();

  publish(event: PluginEventPayload): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber failures so other SSE clients stay healthy.
      }
    }
  }

  subscribe(listener: (event: PluginEventPayload) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
