import websocket from "@fastify/websocket";
import type { FastifyInstance } from "fastify";
import Fastify from "fastify";
import { SingBoxIntegrationService } from "../../services/SingBoxIntegrationService";
import { apiPrefix, apiVersions } from "./apiVersions";
import { ApiStateSource } from "./apiState";
import { logApiRequest, markApiRequestStart } from "./requestLog";
import { apiRoutes } from "./apiRoutes";
import { app } from "electron";
import { registerApiAuth } from "./auth";
import { registerApiErrorHandlers } from "./errors";

const API_HOST = "127.0.0.1";
export const DEFAULT_API_PORT = 49825;

const integrationService = new SingBoxIntegrationService();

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
    logger: !app.isPackaged,
  });

  registerApiErrorHandlers(instance);
  instance.register(websocket);
  instance.register(apiRoutes, { prefix: "/api" });

  instance.addHook("onRequest", async (request) => {
    markApiRequestStart(request);
  });

  registerApiAuth(instance, apiToken)

  instance.addHook("onResponse", async (request, reply) => {
    if (
      reply.statusCode === 101 &&
      request.headers.upgrade?.toLowerCase() === "websocket"
    ) {
      return;
    }
    logApiRequest(request, reply.statusCode);
  });

  const stateSource = new ApiStateSource(integrationService);
  const versions = apiVersions.map((version) => ({
    version,
    ctx: {
      integrationService,
      apiEvents: version.createEvents(stateSource),
    },
  }));
  let disposed = false;
  const disposeEvents = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    for (const { ctx } of versions) {
      ctx.apiEvents.dispose();
    }
    stateSource.dispose();
  };

  instance.addHook("preClose", async () => {
    disposeEvents();
  });

  for (const { version, ctx } of versions) {
    instance.register(
      async (scope) => {
        await version.register(scope, ctx);
      },
      { prefix: apiPrefix(version.versionNumber) },
    );
  }

  try {
    await instance.listen({ host: API_HOST, port });
  } catch (error) {
    disposeEvents();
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
