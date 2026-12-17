import { spawn, spawnSync } from "node:child_process";

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function run(
  command: string,
  args: string[],
  cwd?: string,
): Promise<CommandResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      windowsHide: true,
      shell: false,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      resolve({ code: 1, stdout, stderr: `${stderr}${error.message}` });
    });
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

export function runSync(
  command: string,
  args: string[],
  cwd?: string,
): CommandResult {
  const result = spawnSync(command, args, {
    cwd,
    windowsHide: true,
    encoding: "utf8",
    shell: false,
  });
  return {
    code: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: `${result.stderr ?? ""}${result.error?.message ?? ""}`,
  };
}

export function startDetached(
  command: string,
  args: string[],
  cwd: string,
  env?: NodeJS.ProcessEnv,
): void {
  const child = spawn(command, args, {
    cwd,
    env,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    shell: false,
  });
  child.unref();
}

export function forward(command: string, args: string[], cwd: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: "inherit",
      windowsHide: true,
      shell: false,
    });
    let settled = false;
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      process.off("SIGINT", onSigint);
      resolve(code);
    };
    const onSigint = () => {
      if (child.pid) {
        spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
          windowsHide: true,
          stdio: "ignore",
        });
      }
    };
    process.on("SIGINT", onSigint);
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      process.off("SIGINT", onSigint);
      reject(error);
    });
    child.on("close", (code) => finish(code ?? 0));
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
