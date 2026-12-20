import { onProfilesChanged } from "../profiles";
import { daemonState } from "../state";
import type { SingBoxIntegrationService } from "../../services/SingBoxIntegrationService";
import type {
  SingBoxIntegrationProfile,
  SingBoxIntegrationStatus,
} from "../../shared/types/api";

export interface ApiStateSnapshot {
  status: SingBoxIntegrationStatus;
  profiles: SingBoxIntegrationProfile[];
}

type ApiStateListener = (snapshot: ApiStateSnapshot) => void;

export class ApiStateSource {
  private readonly listeners = new Set<ApiStateListener>();
  private readonly offProfiles: () => void;
  private scheduled = false;
  private broadcasting = false;
  private pending = false;
  private lastSnapshot = "";

  constructor(private readonly integrationService: SingBoxIntegrationService) {
    daemonState.on("change", this.schedule);
    this.offProfiles = onProfilesChanged(this.schedule);
  }

  async getSnapshot(): Promise<ApiStateSnapshot> {
    const [status, profiles] = await Promise.all([
      this.integrationService.getStatus(),
      this.integrationService.getProfiles(),
    ]);
    return { status, profiles };
  }

  onState(listener: ApiStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    daemonState.off("change", this.schedule);
    this.offProfiles();
    this.listeners.clear();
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

  private async broadcast(): Promise<void> {
    if (this.listeners.size === 0) {
      return;
    }
    if (this.broadcasting) {
      this.pending = true;
      return;
    }
    this.broadcasting = true;
    try {
      const snapshot = await this.getSnapshot();
      const encoded = JSON.stringify(snapshot);
      if (encoded !== this.lastSnapshot) {
        this.lastSnapshot = encoded;
        for (const listener of this.listeners) {
          listener(snapshot);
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
