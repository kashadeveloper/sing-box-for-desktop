import { appendApiRequestLog } from "./requestLog";
import type { ApiStateSnapshot, ApiStateSource } from "./apiState";

const SOCKET_OPEN = 1;
const SOCKET_GOING_AWAY = 1001;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;

export interface ApiSocket {
  readonly readyState: number;
  send(payload: string): void;
  close(code?: number, reason?: string): void;
  ping(): void;
  terminate(): void;
  on(event: "close" | "error" | "pong", listener: () => void): void;
}

export interface ApiEventStream {
  addClient(socket: ApiSocket, path: string): void;
  closeClients(): void;
  dispose(): void;
}

export interface ApiEventsOptions<TEvent> {
  source: ApiStateSource;
  format: (snapshot: ApiStateSnapshot) => TEvent;
  heartbeatIntervalMs?: number;
}

export class ApiEvents<TEvent> implements ApiEventStream {
  private readonly clients = new Map<ApiSocket, boolean>();
  private readonly offState: () => void;
  private readonly heartbeatIntervalMs: number;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private lastSnapshot = "";

  constructor(private readonly options: ApiEventsOptions<TEvent>) {
    this.heartbeatIntervalMs =
      options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
    this.offState = options.source.onState((snapshot) => {
      try {
        this.broadcast(snapshot);
      } catch (error) {
        console.error("failed to broadcast API state:", error);
      }
    });
  }

  addClient(socket: ApiSocket, path: string): void {
    this.clients.set(socket, true);
    socket.on("close", () => this.removeClient(socket));
    socket.on("error", () => this.removeClient(socket));
    socket.on("pong", () => this.markAlive(socket));
    appendApiRequestLog({
      method: "WS",
      path,
      status: 101,
      durationMs: 0,
    });
    this.ensureHeartbeat();
    void this.sendSnapshot(socket);
  }

  closeClients(): void {
    for (const client of this.clients.keys()) {
      client.close(SOCKET_GOING_AWAY, "server stopped");
    }
    this.clients.clear();
    this.stopHeartbeat();
  }

  dispose(): void {
    this.offState();
    this.closeClients();
  }

  private removeClient(socket: ApiSocket): void {
    this.clients.delete(socket);
    if (this.clients.size === 0) {
      this.stopHeartbeat();
    }
  }

  private markAlive(socket: ApiSocket): void {
    if (this.clients.has(socket)) {
      this.clients.set(socket, true);
    }
  }

  private ensureHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      return;
    }
    this.heartbeatTimer = setInterval(
      () => this.checkClients(),
      this.heartbeatIntervalMs,
    );
    this.heartbeatTimer.unref();
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private checkClients(): void {
    for (const [client, alive] of this.clients) {
      if (!alive || client.readyState !== SOCKET_OPEN) {
        this.clients.delete(client);
        client.terminate();
        continue;
      }
      this.clients.set(client, false);
      try {
        client.ping();
      } catch {
        this.clients.delete(client);
        client.terminate();
      }
    }
    if (this.clients.size === 0) {
      this.stopHeartbeat();
    }
  }

  private serialize(snapshot: ApiStateSnapshot): string {
    return JSON.stringify(this.options.format(snapshot));
  }

  private async sendSnapshot(socket: ApiSocket): Promise<void> {
    try {
      const payload = this.serialize(await this.options.source.getSnapshot());
      if (socket.readyState === SOCKET_OPEN) {
        socket.send(payload);
      }
    } catch (error) {
      console.error("failed to send API state:", error);
    }
  }

  private broadcast(snapshot: ApiStateSnapshot): void {
    if (this.clients.size === 0) {
      return;
    }
    const payload = this.serialize(snapshot);
    if (payload === this.lastSnapshot) {
      return;
    }
    this.lastSnapshot = payload;
    for (const client of this.clients.keys()) {
      if (client.readyState === SOCKET_OPEN) {
        client.send(payload);
      }
    }
  }
}
