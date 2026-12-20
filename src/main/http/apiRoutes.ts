import type { FastifyInstance } from "fastify";
import { latestApiVersion, supportedApiVersions } from "./apiVersions";
import type { ApiVersionResponse } from "./contracts";

export function apiRoutes(instance: FastifyInstance) {
  instance.get<{ Reply: ApiVersionResponse }>(
    "/version",
    (): ApiVersionResponse => {
      return {
        latest: latestApiVersion,
        supported: supportedApiVersions,
        app_version: __APP_VERSION__,
      };
    },
  );
}
