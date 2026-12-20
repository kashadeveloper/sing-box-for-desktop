import type { FastifyInstance } from "fastify";
import { sendApiError } from "./errors";

export function registerApiAuth(
  instance: FastifyInstance,
  apiToken: string,
): void {
  if (apiToken === "") {
    return;
  }
  instance.addHook("onRequest", async (request, reply) => {
    const isWebSocket =
      request.headers.upgrade?.toLowerCase() === "websocket";
    const authorized = isWebSocket
      ? (request.query as { token?: string }).token === apiToken
      : request.headers.authorization === `Bearer ${apiToken}`;
    if (!authorized) {
      return sendApiError(reply, 401, "invalid authorization");
    }
  });
}
