import type { AgentEventBus } from '../application/ports.ts';
import type { AgentEvent } from '../domain/runtime-types.ts';

/** In-process pub/sub bus broadcasting server-authoritative runtime changes to SSE clients. */
export class InMemoryAgentEventBus implements AgentEventBus {
  private readonly listeners = new Set<(event: AgentEvent) => void>();

  emit(event: AgentEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber failures so one dropped stream never blocks runtime updates.
      }
    }
  }

  subscribe(listener: (event: AgentEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
