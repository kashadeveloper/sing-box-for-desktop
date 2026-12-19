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

export interface ApiStateEvent {
  type: "state";
  data: {
    status: SingBoxIntegrationStatus;
    profiles: SingBoxIntegrationProfile[];
  };
}
