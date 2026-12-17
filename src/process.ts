import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { nginxExe } from "./nginx.js";
import { run, sleep, startDetached } from "./shell.js";
import { samePath } from "./text.js";

export interface RunningProcess {
  pid: number;
  name: string;
  exe: string;
}

export interface Listener {
  port: number;
  pid: number;
  exe: string;
  name: string;
}

const managedPorts = [80, 9000];

export async function findPhpCgi(): Promise<string | null> {
  const result = await run("where.exe", ["php-cgi"]);
  if (result.code !== 0) return null;
  const found = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return found ?? null;
}

export async function processesByExe(
  exePath: string,
): Promise<RunningProcess[]> {
  const all = await listNamedProcesses(["nginx.exe", "php-cgi.exe"]);
  return all.filter((item) => samePath(item.exe, exePath));
}

export async function listenersOnManagedPorts(): Promise<Listener[]> {
  const result = await run("netstat.exe", ["-ano"]);
  const pids = new Map<number, number>();
  for (const line of result.stdout.split(/\r?\n/)) {
    const match = line.match(/^\s*TCP\s+(\S+)\s+\S+\s+LISTENING\s+(\d+)\s*$/i);
    if (!match) continue;
    const port = Number(match[1].match(/:(\d+)$/)?.[1]);
    const pid = Number(match[2]);
    if (!managedPorts.includes(port) || pid <= 0) continue;
    pids.set(port, pid);
  }

  const listeners: Listener[] = [];
  for (const [port, pid] of pids) {
    const info = await processByPid(pid);
    listeners.push({
      port,
      pid,
      exe: info?.exe ?? "",
      name: info?.name ?? "",
    });
  }
  return listeners;
}

export async function startPhpCgi(phpCgi: string): Promise<void> {
  const listening = await listenersOnManagedPorts();
  const holder = listening.find((item) => item.port === 9000);
  if (holder && samePath(holder.exe, phpCgi)) return;
  if (holder) {
    throw new Error(
      `9000 端口已被 ${holder.name || "其他程序"} (PID ${holder.pid}) 占用。先停掉它，再执行 php-dev dev。`,
    );
  }

  startDetached(phpCgi, ["-b", "127.0.0.1:9000"], path.dirname(phpCgi), {
    ...process.env,
    PHP_FCGI_MAX_REQUESTS: "10000",
  });
}

export async function startOrReloadNginx(nginxDir: string): Promise<void> {
  const exe = nginxExe(nginxDir);
  const test = await run(exe, ["-t"], nginxDir);
  if (test.code !== 0) {
    throw new Error(test.stderr || test.stdout || "nginx -t 未通过");
  }

  const running = await processesByExe(exe);
  if (running.length > 0) {
    const reload = await run(exe, ["-s", "reload"], nginxDir);
    if (reload.code !== 0) {
      throw new Error(reload.stderr || reload.stdout || "nginx reload 失败");
    }
    return;
  }

  startDetached(exe, [], nginxDir);
}

export async function stopManaged(
  nginxDir: string,
  phpCgi: string,
): Promise<string[]> {
  const notes: string[] = [];
  const exe = nginxExe(nginxDir);
  const nginxRunning = await processesByExe(exe);

  if (nginxRunning.length > 0) {
    await run(exe, ["-s", "quit"], nginxDir);
    const gone = await waitFor(async () => (await processesByExe(exe)).length === 0, 5000);
    if (!gone) {
      for (const item of await processesByExe(exe)) {
        await killTree(item.pid);
      }
      await waitFor(async () => (await processesByExe(exe)).length === 0, 3000);
    }
  }

  for (const item of await processesByExe(phpCgi)) {
    await killTree(item.pid);
  }
  await waitFor(async () => (await processesByExe(phpCgi)).length === 0, 3000);

  for (const listener of await listenersOnManagedPorts()) {
    const managed = samePath(listener.exe, exe) || samePath(listener.exe, phpCgi);
    if (managed) {
      await killTree(listener.pid);
      continue;
    }
    if (listener.pid > 0) {
      notes.push(
        `${listener.port} 端口由 ${listener.name || "其他程序"} (PID ${listener.pid}) 占用，没有结束它。`,
      );
    }
  }

  await sleep(400);
  return notes;
}

export async function stopNginxUnder(rootDir: string): Promise<void> {
  const prefix = rootDir.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const running = (await listNamedProcesses(["nginx.exe"])).filter((item) => {
    const exe = item.exe.replace(/\\/g, "/").toLowerCase();
    return exe.startsWith(`${prefix}/`);
  });
  const homes = new Set(running.map((item) => path.dirname(item.exe)));
  for (const home of homes) {
    await run(path.join(home, "nginx.exe"), ["-s", "quit"], home);
  }
  const gone = await waitFor(async () => {
    const left = await listNamedProcesses(["nginx.exe"]);
    return left.every((item) => !item.exe.replace(/\\/g, "/").toLowerCase().startsWith(`${prefix}/`));
  }, 5000);
  if (gone) return;
  const left = (await listNamedProcesses(["nginx.exe"])).filter((item) =>
    item.exe.replace(/\\/g, "/").toLowerCase().startsWith(`${prefix}/`),
  );
  for (const item of left) await killTree(item.pid);
}

export async function stillRunning(
  nginxDir: string,
  phpCgi: string,
): Promise<RunningProcess[]> {
  const nginx = await processesByExe(nginxExe(nginxDir));
  const php = await processesByExe(phpCgi);
  return [...nginx, ...php];
}

async function killTree(pid: number): Promise<void> {
  await run("taskkill.exe", ["/PID", String(pid), "/T", "/F"]);
}

async function waitFor(
  predicate: () => Promise<boolean>,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await sleep(300);
  }
  return predicate();
}

interface ProcessRow {
  ProcessId?: number;
  Name?: string;
  ExecutablePath?: string;
}

async function powershellText(script: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "yn-php-dev-"));
  const file = path.join(dir, "query.ps1");
  try {
    await writeFile(file, script, "utf8");
    const result = await run("powershell.exe", [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      file,
    ]);
    return result.stdout.trim();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function listNamedProcesses(names: string[]): Promise<RunningProcess[]> {
  const filter = names.map((name) => `Name = '${name}'`).join(" OR ");
  const output = await powershellText(`
$items = @(Get-CimInstance Win32_Process -Filter "${filter}")
if ($items.Count -eq 0) {
  '[]'
} else {
  $items | Select-Object ProcessId, Name, ExecutablePath | ConvertTo-Json -Compress
}
`);
  return parseProcessList(output);
}

async function processByPid(pid: number): Promise<RunningProcess | null> {
  const output = await powershellText(`
$item = Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}" | Select-Object ProcessId, Name, ExecutablePath
if ($null -eq $item) { 'null' } else { $item | ConvertTo-Json -Compress }
`);
  const rows = parseProcessList(output);
  return rows[0] ?? null;
}

function parseProcessList(output: string): RunningProcess[] {
  if (!output || output === "null") return [];
  const parsed = JSON.parse(output) as ProcessRow | ProcessRow[];
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  return rows
    .filter((row) => row.ProcessId)
    .map((row) => ({
      pid: Number(row.ProcessId),
      name: row.Name ?? "",
      exe: row.ExecutablePath ?? "",
    }));
}
