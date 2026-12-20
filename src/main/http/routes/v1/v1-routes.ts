import type { FastifyInstance } from "fastify";
import type { ApiContext } from "../../apiVersions";
import { ApiError } from "../../errors";
import { sanitizeRequestPath } from "../../requestLog";
import type {
  V1PingResponse,
  V1ProfilesResponse,
  V1StartRequest,
  V1StatusResponse,
} from "./contracts";

export async function v1Routes(server: FastifyInstance, ctx: ApiContext) {
  server.get<{ Reply: V1PingResponse }>("/ping", (): V1PingResponse => "ok");

  server.get<{ Reply: V1StatusResponse }>("/status", async () => {
    return await ctx.integrationService.getStatus();
  });

  server.get<{ Reply: V1ProfilesResponse }>("/profiles", async () => {
    return await ctx.integrationService.getProfiles();
  });

  server.post<{ Body: V1StartRequest; Reply: V1StatusResponse }>(
    "/start",
    async (request) => {
      const profileId = parseStartProfileId(request.body);
      return await ctx.integrationService.start(profileId);
    },
  );

  server.post<{ Reply: V1StatusResponse }>("/stop", async () => {
    return await ctx.integrationService.stop();
  });

  server.get("/ws/events", { websocket: true }, (socket, request) => {
    ctx.apiEvents.addClient(
      socket,
      request.routeOptions.url ?? sanitizeRequestPath(request.url),
    );
  });
}

function parseStartProfileId(body: unknown): string | undefined {
  if (body === undefined || body === null) {
    return undefined;
  }
  if (typeof body !== "object" || Array.isArray(body)) {
    throw new ApiError(400, "request body must be an object");
  }
  const value = (body as { profileId?: unknown }).profileId;
  if (value !== undefined && typeof value !== "string") {
    throw new ApiError(400, "profileId must be a string");
  }
  return value;
}
