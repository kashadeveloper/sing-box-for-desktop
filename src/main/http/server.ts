import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import websocket from "@fastify/websocket";
import { SingBoxIntegrationService } from "../../services/SingBoxIntegrationService";
import { ApiEvents } from "./events";
import { logApiRequest, markApiRequestStart } from "./requestLog";
import { v1Routes } from "./routes/v1/v1-routes";

const API_HOST = "127.0.0.1";
export const DEFAULT_API_PORT = 49825;

const integrationService = new SingBoxIntegrationService();
const apiEvents = new ApiEvents(integrationService);
let server: FastifyInstance | null = null;
let currentToken = "";

export function apiServerListening(): boolean {
  return server !== null && server.server.listening;
}

export async function apiStartServer(
  port = DEFAULT_API_PORT,
  apiToken = currentToken,
): Promise<void> {
  if (server !== null) {
    throw new Error("management api server is already running");
  }
  currentToken = apiToken;
  const instance = Fastify({
    logger: true,
  });
  instance.addHook("onRequest", async (request) => {
    markApiRequestStart(request);
  });
  instance.addHook("onResponse", async (request, reply) => {
    if (
      reply.statusCode === 101 &&
      request.headers.upgrade?.toLowerCase() === "websocket"
    ) {
      return;
    }
    logApiRequest(request, reply.statusCode);
  });
  if (apiToken !== "") {
    instance.addHook("onRequest", async (request, reply) => {
      const authorized = request.url.startsWith("/api/v1/ws")
        ? (request.query as { token?: string }).token === apiToken
        : request.headers.authorization === `Bearer ${apiToken}`;
      if (!authorized) {
        return reply.code(401).send({ error: "unauthorized" });
      }
    });
  }
  instance.register(websocket);
  instance.addHook("preClose", async () => {
    apiEvents.closeClients();
  });
  instance.register(
    async (instance) => {
      await v1Routes(instance, integrationService, apiEvents);
    },
    {
      prefix: "/api/v1",
    },
  );

  try {
    await instance.listen({ host: API_HOST, port });
  } catch (error) {
    await instance.close().catch(() => {});
    throw error;
  }
  server = instance;
}

export async function apiStopServer(): Promise<void> {
  const current = server;
  server = null;
  if (current !== null && current.server.listening) {
    await current.close();
  }
}

export async function apiRestartServer(
  port = DEFAULT_API_PORT,
  apiToken = currentToken,
): Promise<void> {
  await apiStopServer();
  await apiStartServer(port, apiToken);
}
