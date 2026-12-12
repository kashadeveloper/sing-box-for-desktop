import Fastify from "fastify";
import { SingBoxIntegrationService } from "../../services/SingBoxIntegrationService";
import { v1Routes } from "./routes/v1/v1-routes";

const API_HOST = "127.0.0.1";
const DEFAULT_API_PORT = 49825;

const server = Fastify({
  logger: true,
});

const integrationService = new SingBoxIntegrationService();

export async function apiStartServer(port = DEFAULT_API_PORT): Promise<void> {
  server.register(
    async (instance) => {
      await v1Routes(instance, integrationService);
    },
    {
      prefix: "/api/v1",
    },
  );
  await server.listen({ host: API_HOST, port });
}

export async function apiStopServer(): Promise<void> {
  if (server.server.listening) {
    await server.close();
  }
}
