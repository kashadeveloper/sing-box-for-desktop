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

export interface ApiRequestLogEntry {
  id: number;
  timestamp: number;
  method: string;
  path: string;
  status: number;
  durationMs: number;
}

export type ApiRequestLogEvent =
  | { type: "append"; entries: ApiRequestLogEntry[] }
  | { type: "reset" };
