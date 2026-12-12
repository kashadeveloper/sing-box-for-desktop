import { ServiceStatus_Type } from "../shared/gen/daemon/started_service_pb";
import { managedService } from "../main/daemon";
import { profilesState, selectProfile, startSelectedProfile } from "../main/profiles";
import { daemonState } from "../main/state";

export interface SingBoxIntegrationStatus {
  running: boolean;
  connected: boolean;
  activeProfile: {
    id: string;
    name: string;
  } | null;
}

export interface SingBoxIntegrationProfile {
  id: string;
  name: string;
  isActive: boolean;
}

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
    return {
      running: daemonState.status === ServiceStatus_Type.STARTED,
      connected: daemonState.connection.phase === "connected",
      activeProfile:
        selectedProfile === undefined
          ? null
          : {
              id: selectedProfile.id,
              name: selectedProfile.name,
            },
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
}
