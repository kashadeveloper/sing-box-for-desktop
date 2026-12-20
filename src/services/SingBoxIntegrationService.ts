import { ServiceStatus_Type } from "../shared/gen/daemon/started_service_pb";
import { managedService, startedService } from "../main/daemon";
import { profilesState, selectProfile, startSelectedProfile } from "../main/profiles";
import { daemonState } from "../main/state";
import type {
  SingBoxIntegrationProfile,
  SingBoxIntegrationStatus,
} from "../shared/types/api";

export type {
  SingBoxIntegrationProfile,
  SingBoxIntegrationStatus,
} from "../shared/types/api";

const STARTED_AT_TIMEOUT_MS = 3000;

export class SingBoxIntegrationService {
  async getProfiles(): Promise<SingBoxIntegrationProfile[]> {
    const { selectedId, profiles } = profilesState();
    return profiles.map((profile) => ({
      id: profile.id,
      name: profile.name,
      isActive: profile.id === selectedId,
    }));
  }

  async getStatus(): Promise<SingBoxIntegrationStatus> {
    const { selectedId, profiles } = profilesState();
    const selectedProfile = profiles.find((profile) => profile.id === selectedId);
    const running = daemonState.status === ServiceStatus_Type.STARTED;
    const connected = daemonState.connection.phase === "connected";
    const startedFrom = running ? await this.getStartedFrom() : undefined;
    return {
      running,
      connected,
      activeProfile:
        selectedProfile === undefined
          ? null
          : {
              id: selectedProfile.id,
              name: selectedProfile.name,
            },
      ...(startedFrom === undefined ? {} : { startedFrom }),
    };
  }

  async start(profileId?: string): Promise<SingBoxIntegrationStatus> {
    if (daemonState.connection.phase !== "connected") {
      throw new Error(`daemon is not connected: ${daemonState.connection.phase}`);
    }
    if (profileId !== undefined && profileId !== "") {
      await selectProfile(profileId);
    }
    await startSelectedProfile();
    return this.getStatus();
  }

  async stop(): Promise<SingBoxIntegrationStatus> {
    if (managedService === null) {
      throw new Error("daemon is not available");
    }
    await managedService.stopService({});
    return this.getStatus();
  }

  private async getStartedFrom(): Promise<number | undefined> {
    if (startedService === null) {
      return undefined;
    }
    try {
      const response = await startedService.getStartedAt(
        {},
        { timeoutMs: STARTED_AT_TIMEOUT_MS },
      );
      const startedFrom = Number(response.startedAt);
      return Number.isFinite(startedFrom) && startedFrom > 0
        ? startedFrom
        : undefined;
    } catch {
      return undefined;
    }
  }
}
