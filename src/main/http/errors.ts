import type { FastifyInstance, FastifyReply } from "fastify";
import type { ApiErrorExtra, ApiErrorResponse } from "./contracts";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra: ApiErrorExtra = {},
  ) {
    super(message);
    this.name = "ApiError";
  }

  toResponse(): ApiErrorResponse {
    return apiErrorResponse(this.status, this.message, this.extra);
  }
}

export function apiErrorResponse(
  status: number,
  message: string,
  extra: ApiErrorExtra = {},
): ApiErrorResponse {
  const response: ApiErrorResponse = { status, message };
  return Object.assign(response, extra, { status, message });
}

export function sendApiError(
  reply: FastifyReply,
  status: number,
  message: string,
  extra?: ApiErrorExtra,
): FastifyReply {
  return reply.code(status).send(apiErrorResponse(status, message, extra));
}

export function registerApiErrorHandlers(instance: FastifyInstance): void {
  instance.setNotFoundHandler((_request, reply) => {
    return sendApiError(reply, 404, "not found");
  });

  instance.setErrorHandler((error: unknown, request, reply) => {
    if (error instanceof ApiError) {
      return reply.code(error.status).send(error.toResponse());
    }
    const status = resolveErrorStatus(error);
    if (status >= 500) {
      request.log.error(error);
    }
    const extra: ApiErrorExtra = {};
    const validation = getValidation(error);
    if (validation !== undefined) {
      extra.details = validation;
    }
    const message =
      error instanceof Error ? error.message : "";
    return sendApiError(
      reply,
      status,
      message || defaultErrorMessage(status),
      extra,
    );
  });
}

function resolveErrorStatus(error: unknown): number {
  if (typeof error !== "object" || error === null || !("statusCode" in error)) {
    return 500;
  }
  const statusCode = (error as { statusCode?: unknown }).statusCode;
  return typeof statusCode === "number" &&
    statusCode >= 400 &&
    statusCode <= 599
    ? statusCode
    : 500;
}

function getValidation(error: unknown): unknown {
  if (typeof error !== "object" || error === null || !("validation" in error)) {
    return undefined;
  }
  return (error as { validation?: unknown }).validation;
}

function defaultErrorMessage(status: number): string {
  switch (status) {
    case 400:
      return "bad request";
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 404:
      return "not found";
    case 500:
      return "internal server error";
    default:
      return "error";
  }
}
