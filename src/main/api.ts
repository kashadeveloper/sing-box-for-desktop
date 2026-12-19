import { app, BrowserWindow, clipboard, ipcMain, safeStorage } from "electron";

import {
  API_CLEAR_REQUEST_LOG,
  API_COPY_CONNECTION_STRING,
  API_GET_REQUEST_LOG,
  API_GET_STATE,
  API_REGENERATE_TOKEN,
  API_REQUEST_LOG_CHANGED,
  API_SET_ENABLED,
  API_SET_PORT,
} from "../shared/ipc";
import type {
  ApiRequestLogEntry,
  ApiRequestLogEvent,
  ApiState,
} from "../shared/ipc";
import { parseBooleanPreference, Preference } from "./database";
import {
  clearApiRequestLog,
  getApiRequestLog,
  onApiRequestLog,
} from "./http/requestLog";
import {
  DEFAULT_API_PORT,
  apiRestartServer,
  apiServerListening,
  apiStartServer,
  apiStopServer,
} from "./http/server";
import { randomBytes } from "crypto";
import fs from "node:fs/promises";
import path from "node:path";

const tokenFile = path.join(app.getPath("userData"), "api-token.bin");
const REQUEST_LOG_BATCH_INTERVAL_MS = 100;

let pendingRequestLogEntries: ApiRequestLogEntry[] = [];
let requestLogFlushTimer: NodeJS.Timeout | null = null;

function sendRequestLogEvent(event: ApiRequestLogEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.webContents.isDestroyed()) {
      window.webContents.send(API_REQUEST_LOG_CHANGED, event);
    }
  }
}

function flushRequestLogEntries(): void {
  requestLogFlushTimer = null;
  if (pendingRequestLogEntries.length === 0) {
    return;
  }
  const entries = pendingRequestLogEntries;
  pendingRequestLogEntries = [];
  sendRequestLogEvent({ type: "append", entries });
}

function queueRequestLogEntry(entry: ApiRequestLogEntry): void {
  pendingRequestLogEntries.push(entry);
  if (requestLogFlushTimer === null) {
    requestLogFlushTimer = setTimeout(flushRequestLogEntries, REQUEST_LOG_BATCH_INTERVAL_MS);
  }
}

export function parseApiPort(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1024 ||
    value > 65535
  ) {
    throw new Error("invalid port");
  }
  return value;
}

export async function getApiToken(): Promise<string> {
  try {
    const data = await fs.readFile(tokenFile);
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(data);
    if (shouldReEncrypt) await saveToken(result);
    return result;
  } catch {
    const token = randomBytes(32).toString("hex");
    await saveToken(token);
    return token;
  }
}

async function saveToken(token: string) {
  const encrypted = await safeStorage.encryptStringAsync(token);
  await fs.writeFile(tokenFile, encrypted, { mode: 0o600 });
}

const apiEnabledPreference = new Preference(
  "api_enabled",
  false,
  parseBooleanPreference,
);
const apiPortPreference = new Preference(
  "api_port",
  DEFAULT_API_PORT,
  parseApiPort,
);

export function apiConfiguredPort(): number {
  return apiPortPreference.get();
}

export function apiAutoStartEnabled(): boolean {
  return apiEnabledPreference.get();
}

export async function regenerateToken(): Promise<string> {
  const previousToken = await getApiToken();
  const token = randomBytes(32).toString("hex");
  await saveToken(token);
  if (apiServerListening()) {
    try {
      await apiRestartServer(apiPortPreference.get(), token);
    } catch (error) {
      try {
        await saveToken(previousToken);
      } catch (restoreTokenError) {
        console.error(
          "failed to restore management api token: " +
            (restoreTokenError as Error).message,
          restoreTokenError,
        );
      }
      try {
        await apiRestartServer(apiPortPreference.get(), previousToken);
      } catch (restoreServerError) {
        console.error(
          "failed to restore management api server: " +
            (restoreServerError as Error).message,
          restoreServerError,
        );
      }
      throw error;
    }
  }
  return token;
}

export function registerApi(): void {
  ipcMain.handle(API_GET_STATE, (): ApiState => {
    return {
      enabled: apiEnabledPreference.get(),
      port: apiPortPreference.get(),
      listening: apiServerListening(),
    };
  });

  ipcMain.handle(API_SET_ENABLED, async (_event, value: unknown) => {
    const enabled = parseBooleanPreference(value);
    if (enabled) {
      if (!apiServerListening()) {
        const apiToken = await getApiToken();
        await apiStartServer(apiPortPreference.get(), apiToken);
      }
    } else if (apiServerListening()) {
      await apiStopServer();
    }
    apiEnabledPreference.set(enabled);
  });

  ipcMain.handle(API_SET_PORT, async (_event, value: unknown) => {
    const port = parseApiPort(value);
    const previousPort = apiPortPreference.get();
    if (port === previousPort) {
      return;
    }
    if (apiServerListening()) {
      const apiToken = await getApiToken();
      try {
        await apiRestartServer(port, apiToken);
      } catch (error) {
        try {
          await apiRestartServer(previousPort, apiToken);
        } catch (restoreError) {
          console.error(
            "failed to restore management api server: " +
              (restoreError as Error).message,
            restoreError,
          );
        }
        throw error;
      }
    } else if (apiAutoStartEnabled()) {
      const apiToken = await getApiToken();
      await apiStartServer(port, apiToken);
    }
    apiPortPreference.set(port);
  });

  ipcMain.handle(API_REGENERATE_TOKEN, async () => {
    await regenerateToken();
  });

  ipcMain.handle(API_COPY_CONNECTION_STRING, async () => {
    const apiToken = await getApiToken();
    clipboard.writeText(`127.0.0.1:${apiPortPreference.get()}#${apiToken}`);
  });

  onApiRequestLog(queueRequestLogEntry);

  ipcMain.handle(API_GET_REQUEST_LOG, () => getApiRequestLog());

  ipcMain.handle(API_CLEAR_REQUEST_LOG, () => {
    clearApiRequestLog();
    pendingRequestLogEntries = [];
    if (requestLogFlushTimer !== null) {
      clearTimeout(requestLogFlushTimer);
      requestLogFlushTimer = null;
    }
    sendRequestLogEvent({ type: "reset" });
  });
}
