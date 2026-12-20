export interface V1ActiveProfile {
  id: string;
  name: string;
}

export interface V1StatusResponse {
  running: boolean;
  connected: boolean;
  activeProfile: V1ActiveProfile | null;
  /** Unix timestamp in milliseconds when the service was started, if running. */
  startedFrom?: number;
}

export interface V1Profile {
  id: string;
  name: string;
  isActive: boolean;
}

export type V1ProfilesResponse = V1Profile[];

export type V1PingResponse = "ok";

export interface V1StartRequest {
  profileId?: string;
}

export interface V1ApiStateData {
  status: V1StatusResponse;
  profiles: V1ProfilesResponse;
}

export interface V1ApiStateEvent {
  type: "state";
  data: V1ApiStateData;
}

export type V1ApiEvent = V1ApiStateEvent;
