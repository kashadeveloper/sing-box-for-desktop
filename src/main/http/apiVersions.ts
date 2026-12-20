import type { FastifyInstance } from "fastify";
import type { SingBoxIntegrationService } from "../../services/SingBoxIntegrationService";
import type { ApiEventStream } from "./apiEvents";
import type { ApiStateSource } from "./apiState";
import { createV1ApiEvents } from "./routes/v1/events";
import { v1Routes } from "./routes/v1/v1-routes";

export interface ApiContext {
  integrationService: SingBoxIntegrationService;
  apiEvents: ApiEventStream;
}

export interface ApiVersionDefinition {
  versionNumber: number;
  createEvents(source: ApiStateSource): ApiEventStream;
  register(instance: FastifyInstance, ctx: ApiContext): Promise<void> | void;
}

export const apiVersions: ApiVersionDefinition[] = [
  {
    versionNumber: 1,
    createEvents: createV1ApiEvents,
    register: v1Routes,
  },
];
export const apiPrefix = (majorVersion: number) => `/api/v${majorVersion}`;
export const supportedApiVersions = apiVersions.map((x) => x.versionNumber);
export const latestApiVersion = Math.max(...supportedApiVersions);
