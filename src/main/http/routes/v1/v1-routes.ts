import { FastifyInstance } from "fastify";
import { SingBoxIntegrationService } from "../../../../services/SingBoxIntegrationService";
import type { ApiEvents } from "../../events";

export async function v1Routes(
  server: FastifyInstance,
  integrationService: SingBoxIntegrationService,
  apiEvents: ApiEvents,
) {
  server.get("/ping", () => "ok");

  server.get("/status", async () => {
    return await integrationService.getStatus();
  });

  server.get("/profiles", async () => {
    return await integrationService.getProfiles();
  });

  server.post("/start", async (request) => {
    const body = request.body;
    let profileId: string | undefined;
    if (body !== undefined && body !== null) {
      if (typeof body !== "object" || Array.isArray(body)) {
        throw new Error("request body must be an object");
      }
      const value = (body as { profileId?: unknown }).profileId;
      if (value !== undefined && typeof value !== "string") {
        throw new Error("profileId must be a string");
      }
      profileId = value;
    }
    return await integrationService.start(profileId);
  });

  server.post("/stop", async () => {
    return await integrationService.stop();
  });

  server.get("/ws/events", { websocket: true }, (socket) => {
    apiEvents.addClient(socket);
  });
}
