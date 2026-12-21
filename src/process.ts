import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { nginxExe } from "./nginx.js";
import { run, runSync, sleep, startDetached } from "./shell.js";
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

const httpPort = 80;

function managedPorts(fastcgiPort: number): number[] {
  return [httpPort, fastcgiPort];
}

export function killPortCommand(pid: number): string {
  return `taskkill /PID ${pid} /T /F`;
}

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

export async function listenersOnManagedPorts(fastcgiPort: number): Promise<Listener[]> {
  const pids = await listeningPids(fastcgiPort);
  if (pids.size === 0) return [];
  const processes = await queryProcesses(["nginx.exe", "php-cgi.exe"], [...pids.values()]);
  return listenersFor(pids, processes);
}

export async function startPhpCgi(phpCgi: string, port: number): Promise<void> {
  const listening = await listenersOnManagedPorts(port);
  const holder = listening.find((item) => item.port === port);
  if (holder && samePath(holder.exe, phpCgi)) return;

  const running = await processesByExe(phpCgi);
  if (running.length > 0) {
    killTreeSync(running.map((item) => item.pid));
    const gone = await waitFor(async () => (await processesByExe(phpCgi)).length === 0, 5000);
    if (!gone) {
      throw new Error("php-cgi 还在运行，没法换端口。请先执行 php-dev stop。");
    }
  }

  const after = await listenersOnManagedPorts(port);
  const occupied = after.find((item) => item.port === port);
  if (occupied) {
    throw new Error(
      `${port} 端口已被 ${occupied.name || "其他程序"} (PID ${occupied.pid}) 占用，站点起不来。\n结束进程：${killPortCommand(occupied.pid)}\n然后再执行 php-dev dev。`,
    );
  }

  startDetached(phpCgi, ["-b", `127.0.0.1:${port}`], path.dirname(phpCgi), {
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
  fastcgiPort: number,
): Promise<string[]> {
  return stopManagedSync(nginxDir, phpCgi, fastcgiPort);
}

export function stopManagedSync(nginxDir: string, phpCgi: string, fastcgiPort: number): string[] {
  const exe = nginxExe(nginxDir);
  const listening = listeningPidsSync(fastcgiPort);
  const processes = queryProcessesSync(["nginx.exe", "php-cgi.exe"], [...listening.values()]);
  const byPid = new Map(processes.map((item) => [item.pid, item]));
  const targets = new Set<number>();

  for (const item of processes) {
    if (samePath(item.exe, exe) || samePath(item.exe, phpCgi)) targets.add(item.pid);
  }
  for (const pid of nginxPidFile(nginxDir)) {
    if (byPid.get(pid)?.name.toLowerCase() === "nginx.exe") targets.add(pid);
  }
  killTreeSync([...targets]);

  const notes: string[] = [];
  for (const [port, pid] of listening) {
    if (targets.has(pid)) continue;
    const info = byPid.get(pid);
    notes.push(
      `${port} 端口由 ${info?.name || "其他程序"} (PID ${pid}) 占用，没有结束它。结束进程：${killPortCommand(pid)}`,
    );
  }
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
  killTreeSync(left.map((item) => item.pid));
}

export async function stillRunning(
  nginxDir: string,
  phpCgi: string,
): Promise<RunningProcess[]> {
  const all = await listNamedProcesses(["nginx.exe", "php-cgi.exe"]);
  const exe = nginxExe(nginxDir);
  return all.filter((item) => samePath(item.exe, exe) || samePath(item.exe, phpCgi));
}

function killTreeSync(pids: number[]): void {
  const ids = pids.filter((pid) => Number.isInteger(pid) && pid > 0);
  if (ids.length === 0) return;
  runSync("taskkill.exe", [...ids.flatMap((pid) => ["/PID", String(pid)]), "/T", "/F"]);
}

function nginxPidFile(nginxDir: string): number[] {
  const file = path.join(nginxDir, "logs", "nginx.pid");
  if (!existsSync(file)) return [];
  const pid = Number(readFileSync(file, "utf8").trim());
  return Number.isInteger(pid) && pid > 0 ? [pid] : [];
}

function listeningPidsSync(fastcgiPort: number): Map<number, number> {
  return parseListening(runSync("netstat.exe", ["-ano"]).stdout, fastcgiPort);
}

async function listeningPids(fastcgiPort: number): Promise<Map<number, number>> {
  return parseListening((await run("netstat.exe", ["-ano"])).stdout, fastcgiPort);
}

function parseListening(stdout: string, fastcgiPort: number): Map<number, number> {
  const ports = managedPorts(fastcgiPort);
  const pids = new Map<number, number>();
  for (const line of stdout.split(/\r?\n/)) {
    const match = line.match(/^\s*TCP\s+(\S+)\s+\S+\s+LISTENING\s+(\d+)\s*$/i);
    if (!match) continue;
    const port = Number(match[1].match(/:(\d+)$/)?.[1]);
    const pid = Number(match[2]);
    if (!ports.includes(port) || pid <= 0) continue;
    pids.set(port, pid);
  }
  return pids;
}

function listenersFor(pids: Map<number, number>, processes: RunningProcess[]): Listener[] {
  const byPid = new Map(processes.map((item) => [item.pid, item]));
  return [...pids].map(([port, pid]) => ({
    port,
    pid,
    exe: byPid.get(pid)?.exe ?? "",
    name: byPid.get(pid)?.name ?? "",
  }));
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
  Id?: number;
  ProcessId?: number;
  ProcessName?: string;
  Name?: string;
  Path?: string;
  ExecutablePath?: string;
}

async function listNamedProcesses(names: string[]): Promise<RunningProcess[]> {
  return queryProcesses(names, []);
}

async function queryProcesses(names: string[], pids: number[]): Promise<RunningProcess[]> {
  const result = await run("powershell.exe", ["-NoProfile", "-Command", processScript(names, pids)]);
  return parseProcessList(result.stdout);
}

function queryProcessesSync(names: string[], pids: number[]): RunningProcess[] {
  const result = runSync("powershell.exe", ["-NoProfile", "-Command", processScript(names, pids)]);
  return parseProcessList(result.stdout);
}

function processScript(names: string[], pids: number[]): string {
  const nameArgs = [...new Set(names.map((name) => name.replace(/\.exe$/i, "")))].join(",");
  const idArgs = [...new Set(pids.filter((pid) => pid > 0))].join(",");
  const named = nameArgs
    ? `$named = @(Get-Process -Name ${nameArgs} -ErrorAction SilentlyContinue)`
    : "$named = @()";
  const extra = idArgs
    ? `$extra = @(Get-Process -Id ${idArgs} -ErrorAction SilentlyContinue)`
    : "$extra = @()";
  return `${named}; ${extra}; @($named + $extra) | Select-Object Id,ProcessName,Path | ConvertTo-Json -Compress`;
}

function parseProcessList(output: string): RunningProcess[] {
  const text = output.replace(/^\uFEFF/, "").replace(/\u0000/g, "").trim();
  if (!text || text === "null") return [];
  let parsed: ProcessRow | ProcessRow[];
  try {
    parsed = JSON.parse(text) as ProcessRow | ProcessRow[];
  } catch {
    return [];
  }
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  const seen = new Set<number>();
  const processes: RunningProcess[] = [];
  for (const row of rows) {
    const pid = Number(row.Id ?? row.ProcessId);
    if (!pid || seen.has(pid)) continue;
    seen.add(pid);
    const rawName = row.ProcessName ?? row.Name ?? "";
    processes.push({
      pid,
      name: rawName.toLowerCase().endsWith(".exe") ? rawName : `${rawName}.exe`,
      exe: row.Path ?? row.ExecutablePath ?? "",
    });
  }
  return processes;
}
