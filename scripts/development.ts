import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { buildHostWaylandMenuModule, waylandMenuSourcePaths } from "./waylandMenu";
import { buildWindowsShareModule } from "./windowsShare";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const binDirectory = path.join(repositoryRoot, "bin");
const developmentDaemonWorkingDirectory = path.join(binDirectory, "temp-daemon");
const developmentUserDataDirectory = path.join(binDirectory, "sing-user-data");

const scriptArguments = process.argv.slice(2);
if (scriptArguments[0] === "--") {
  scriptArguments.shift();
}

const commandLine = parseArgs({
  args: scriptArguments,
  options: {
    "daemon-socket": { type: "string" },
    "user-data": { type: "string" },
    "test-script": { type: "string" },
  },
}).values;

let interrupted = false;
let daemonProcess: ChildProcess | null = null;
let applicationProcess: ChildProcess | null = null;

function killApplicationGroup(signal: NodeJS.Signals) {
  if (applicationProcess?.pid === undefined || processExited(applicationProcess)) {
    return;
  }
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(applicationProcess.pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    return;
  }
  try {
    process.kill(-applicationProcess.pid, signal);
  } catch {
    applicationProcess.kill(signal);
  }
}

function handleSignal() {
  interrupted = true;
  killApplicationGroup("SIGTERM");
  daemonProcess?.kill("SIGTERM");
}

process.on("SIGINT", handleSignal);
process.on("SIGTERM", handleSignal);

function runChecked(command: string, commandArguments: string[], workingDirectory = repositoryRoot) {
  const result = spawnSync(command, commandArguments, { cwd: workingDirectory, stdio: "inherit" });
  if (result.status !== 0) {
    console.error(
      `command failed: ${command} ${commandArguments.join(" ")} (exit code ${result.status ?? 1})`,
    );
    process.exit(result.status ?? 1);
  }
}

function developmentDaemonPath(): string {
  const executableName =
    process.platform === "win32" ? "sing-box-daemon.exe" : "sing-box-daemon";
  const candidates = [path.join(binDirectory, executableName)];
  if (process.platform === "win32") {
    candidates.push(path.join(binDirectory, "windows", process.arch, executableName));
  }
  const executablePath = candidates.find((candidate) => fs.existsSync(candidate));
  if (executablePath === undefined) {
    throw new Error(
      `development daemon binary not found, expected one of: ${candidates.join(", ")}`,
    );
  }
  return executablePath;
}

function ensureGenerated() {
  if (!fs.existsSync(path.join(repositoryRoot, "dashboard", "package.json"))) {
    console.error("dashboard submodule is not initialized, run: git submodule update --init --recursive");
    process.exit(1);
  }
  if (!fs.existsSync(path.join(repositoryRoot, "dashboard", "node_modules"))) {
    runChecked("pnpm", ["-C", "dashboard", "install"]);
  }
  if (!fs.existsSync(path.join(repositoryRoot, "dashboard", "src", "gen"))) {
    runChecked("pnpm", ["-C", "dashboard", "generate"]);
  }
  if (!fs.existsSync(path.join(repositoryRoot, "src", "shared", "gen"))) {
    runChecked("pnpm", ["generate"]);
  }
}

function moduleIsCurrent(outputPath: string, sourcePaths: string[]): boolean {
  const outputModifiedAt = fs.existsSync(outputPath) ? fs.statSync(outputPath).mtimeMs : 0;
  return sourcePaths.every((sourcePath) => fs.statSync(sourcePath).mtimeMs <= outputModifiedAt);
}

async function ensureWindowsShareModule() {
  const moduleDirectory = path.join(repositoryRoot, "native", "windows-share");
  const outputPath = path.join(moduleDirectory, "build", "Release", "windows_share.node");
  const sourcePaths = [
    path.join(moduleDirectory, "Cargo.lock"),
    path.join(moduleDirectory, "Cargo.toml"),
    path.join(moduleDirectory, "build.rs"),
    path.join(moduleDirectory, "src", "lib.rs"),
  ];
  if (moduleIsCurrent(outputPath, sourcePaths)) {
    return;
  }
  await buildWindowsShareModule(process.arch, outputPath);
  if (!fs.existsSync(outputPath)) {
    throw new Error(`Windows sharing module does not exist: ${outputPath}`);
  }
}

function ensureWaylandMenuModule() {
  const outputPath = path.join(repositoryRoot, "native", "wayland-menu", "build", "Release", "wayland_menu.node");
  if (moduleIsCurrent(outputPath, waylandMenuSourcePaths)) {
    return;
  }
  try {
    buildHostWaylandMenuModule(outputPath);
  } catch (error) {
    console.warn(
      `failed to build the Wayland menu module, the tray menu falls back to XWayland: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

// pnpm run doubles backslashes in forwarded arguments on Windows, which turns
// \\.\pipe\... into \\\\.\\pipe\..., so normalize the daemon socket path.
function normalizeDaemonSocketPath(path: string): string {
  if (process.platform !== "win32" || !path.startsWith("\\\\")) {
    return path;
  }
  return `\\${path.replace(/\\{2,}/gu, "\\")}`;
}

function startApplication(daemonEndpoint: string): ChildProcess {
  const electronArguments = [`--daemon-socket=${daemonEndpoint}`];
  // electron-vite exits and tears down the process group when the instance it
  // spawned exits, so the relaunch in src/main/index.ts cannot survive it.
  if (process.platform === "linux" && process.env.DISPLAY !== undefined) {
    electronArguments.push("--ozone-platform=x11");
  }
  electronArguments.push(
    `--user-data=${commandLine["user-data"] ?? developmentUserDataDirectory}`,
  );
  if (commandLine["test-script"]) {
    electronArguments.push(`--test-script=${commandLine["test-script"]}`);
  }
  return spawn(
    process.execPath,
    [
      path.join(repositoryRoot, "node_modules", "electron-vite", "bin", "electron-vite.js"),
      "dev",
      "--",
      ...electronArguments,
    ],
    {
      cwd: repositoryRoot,
      stdio: "inherit",
      // Detaching on Windows gives the child a console whose inherited stdio
      // handles are invalid from Node's point of view, so Vite dies with
      // EBADF as soon as it writes to stdout.
      detached: process.platform !== "win32",
    },
  );
}

function processExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function waitForExit(child: ChildProcess, timeoutMilliseconds: number): Promise<boolean> {
  if (processExited(child)) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMilliseconds);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

function allocateDaemonListenAddress(): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close();
        reject(new Error("failed to allocate a development daemon port"));
        return;
      }
      const { port } = address;
      server.close(() => resolve(`127.0.0.1:${port}`));
    });
  });
}

async function waitForEndpoint(endpoint: string, daemon: ChildProcess): Promise<void> {
  const url = new URL(endpoint);
  const host = url.hostname;
  const port = Number(url.port);
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (processExited(daemon)) {
      throw new Error("the daemon exited before listening");
    }
    const reachable = await new Promise<boolean>((resolve) => {
      const socket = net.connect({ host, port });
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => {
        socket.destroy();
        resolve(false);
      });
    });
    if (reachable) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("timed out waiting for the daemon endpoint");
}

function applicationExitCode(application: ChildProcess): Promise<number> {
  return new Promise((resolve) => {
    application.on("exit", (code, signal) => {
      if (interrupted) {
        resolve(0);
      } else {
        resolve(code ?? (signal !== null ? 1 : 0));
      }
    });
  });
}

async function main(): Promise<number> {
  ensureGenerated();
  if (process.platform === "linux") {
    ensureWaylandMenuModule();
  }
  if (commandLine["daemon-socket"]) {
    if (process.platform === "win32") {
      try {
        await ensureWindowsShareModule();
      } catch (error) {
        console.warn(
          `failed to build the Windows sharing module: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    applicationProcess = startApplication(
      normalizeDaemonSocketPath(commandLine["daemon-socket"]),
    );
    return applicationExitCode(applicationProcess);
  }
  const listenAddress = await allocateDaemonListenAddress();
  const daemonEndpoint = `http://${listenAddress}`;
  const daemon = spawn(
    developmentDaemonPath(),
    [
      "run",
      "--working-directory",
      developmentDaemonWorkingDirectory,
      "--listen",
      listenAddress,
    ],
    {
      cwd: repositoryRoot,
      stdio: "inherit",
    },
  );
  daemonProcess = daemon;
  try {
    await waitForEndpoint(daemonEndpoint, daemon);
    applicationProcess = startApplication(daemonEndpoint);
    daemon.on("exit", () => {
      if (!interrupted && applicationProcess !== null && !processExited(applicationProcess)) {
        console.error("the daemon exited unexpectedly");
        killApplicationGroup("SIGTERM");
      }
    });
    return await applicationExitCode(applicationProcess);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  } finally {
    killApplicationGroup("SIGTERM");
    if (!processExited(daemon)) {
      daemon.kill("SIGTERM");
      const exited = await waitForExit(daemon, 5000);
      if (!exited) {
        daemon.kill("SIGKILL");
      }
    }
  }
}

try {
  process.exit(await main());
} catch (error) {
  console.error(error);
  process.exit(1);
}
