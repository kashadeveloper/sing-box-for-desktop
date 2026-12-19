import { onProfilesChanged } from "../profiles";
import { daemonState } from "../state";
import { appendApiRequestLog } from "./requestLog";
import type { SingBoxIntegrationService } from "../../services/SingBoxIntegrationService";
import type { ApiStateEvent } from "../../shared/types/api";

const SOCKET_OPEN = 1;
const SOCKET_GOING_AWAY = 1001;

interface ApiSocket {
  readonly readyState: number;
  send(payload: string): void;
  close(code?: number, reason?: string): void;
  on(event: "close" | "error", listener: () => void): void;
}

export class ApiEvents {
  private readonly clients = new Set<ApiSocket>();
  private readonly offProfiles: () => void;
  private scheduled = false;
  private broadcasting = false;
  private pending = false;
  private lastSnapshot = "";

  constructor(private readonly integrationService: SingBoxIntegrationService) {
    daemonState.on("change", this.schedule);
    this.offProfiles = onProfilesChanged(this.schedule);
  }

  addClient(socket: ApiSocket): void {
    this.clients.add(socket);
    socket.on("close", () => this.clients.delete(socket));
    socket.on("error", () => this.clients.delete(socket));
    appendApiRequestLog({
      method: "WS",
      path: "/api/v1/ws/events",
      status: 101,
      durationMs: 0,
    });
    void this.sendSnapshot(socket);
  }

  closeClients(): void {
    for (const client of this.clients) {
      client.close(SOCKET_GOING_AWAY, "server stopped");
    }
    this.clients.clear();
  }

  dispose(): void {
    daemonState.off("change", this.schedule);
    this.offProfiles();
    this.closeClients();
  }

  private readonly schedule = (): void => {
    if (this.scheduled) {
      return;
    }
    if (this.broadcasting) {
      this.pending = true;
      return;
    }
    this.scheduled = true;
    setImmediate(() => {
      this.scheduled = false;
      void this.broadcast();
    });
  };

  private async snapshot(): Promise<string> {
    const [status, profiles] = await Promise.all([
      this.integrationService.getStatus(),
      this.integrationService.getProfiles(),
    ]);
    const event: ApiStateEvent = {
      type: "state",
      data: { status, profiles },
    };
    return JSON.stringify(event);
  }

  private async sendSnapshot(socket: ApiSocket): Promise<void> {
    try {
      const payload = await this.snapshot();
      if (socket.readyState === SOCKET_OPEN) {
        socket.send(payload);
      }
    } catch (error) {
      console.error("failed to send API state:", error);
    }
  }

  private async broadcast(): Promise<void> {
    if (this.clients.size === 0) {
      return;
    }
    if (this.broadcasting) {
      this.pending = true;
      return;
    }
    this.broadcasting = true;
    try {
      const payload = await this.snapshot();
      if (payload !== this.lastSnapshot) {
        this.lastSnapshot = payload;
        for (const client of this.clients) {
          if (client.readyState === SOCKET_OPEN) {
            client.send(payload);
          }
        }
      }
    } catch (error) {
      console.error("failed to broadcast API state:", error);
    } finally {
      this.broadcasting = false;
      if (this.pending) {
        this.pending = false;
        this.schedule();
      }
    }
  }
}
