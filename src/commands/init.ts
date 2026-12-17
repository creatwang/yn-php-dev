import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { confirm, input, select } from "@inquirer/prompts";
import pc from "picocolors";
import { loadConfig } from "../config.js";
import { stopManaged, stopNginxUnder } from "../process.js";
import { configureAfterNginx } from "./create.js";
import { run } from "../shell.js";
import { assertWindows } from "../windows.js";

const installRoot = () => path.join(os.homedir(), ".yn-php-dev", "nginx");

export async function init(): Promise<void> {
  assertWindows();
  await resetInstalledNginx();
  const versions = await listStableVersions();
  const version = await select({
    message: "选择 Nginx 稳定版",
    choices: versions.map((item) => ({ name: item, value: item })),
  });
  const nginxDir = await downloadNginx(version);
  console.log(pc.green(`Nginx ${version} 已就绪`));
  console.log(`Nginx 目录：${nginxDir}`);
  await configureAfterNginx(nginxDir, {
    nginxVersion: version,
    retryCommand: "yn-php-dev init",
  });
}

async function resetInstalledNginx(): Promise<void> {
  const current = await loadConfig().catch(() => null);
  if (current) {
    console.log("正在停止已运行的 Nginx 和 php-cgi");
    const notes = await stopManaged(current.nginxDir, current.phpCgi);
    for (const note of notes) console.log(note);
  }
  await stopNginxUnder(installRoot());
  await rm(installRoot(), { recursive: true, force: true });
  console.log("已删除旧的 Nginx 目录");
}

async function listStableVersions(): Promise<string[]> {
  const response = await fetch("https://nginx.org/download/");
  if (!response.ok) throw new Error("无法获取 Nginx 版本列表");
  const html = await response.text();
  const found = new Map<string, string>();
  for (const match of html.matchAll(/nginx-(\d+)\.(\d+)\.(\d+)\.zip/g)) {
    const major = Number(match[1]);
    const minor = Number(match[2]);
    const patch = Number(match[3]);
    if (minor % 2 !== 0) continue;
    const branch = `${major}.${minor}`;
    const version = `${major}.${minor}.${patch}`;
    const current = found.get(branch);
    if (!current || patch > Number(current.split(".")[2])) found.set(branch, version);
  }
  const versions = [...found.values()].sort((left, right) => compareVersion(right, left)).slice(0, 6);
  if (versions.length === 0) throw new Error("没有找到 Nginx 稳定版");
  return versions;
}

function compareVersion(left: string, right: string): number {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

export async function askNginxVersion(required: boolean, current?: string): Promise<string> {
  return input({
    message: required ? "Nginx 版本号（例如 1.30.9）" : "Nginx 版本号，直接回车保持不变",
    default: current,
    validate: (value) => {
      const next = value.trim();
      if (!next) return required ? "请输入版本号" : true;
      if (!/^\d+\.\d+\.\d+$/.test(next)) return "版本号格式是 1.30.9 这种";
      return true;
    },
  }).then((value) => value.trim());
}

export async function downloadNginx(version: string): Promise<string> {
  const nginxHome = nginxHomeFor(version);
  if (await exists(path.join(nginxHome, "nginx.exe"))) {
    const again = await confirm({
      message: `${nginxHome} 已存在，重新下载并覆盖？`,
      default: false,
    });
    if (!again) return nginxHome;
  }

  const zipPath = path.join(os.tmpdir(), `nginx-${version}.zip`);
  const url = `https://nginx.org/download/nginx-${version}.zip`;
  console.log(`正在下载 ${url}`);
  const response = await fetch(url);
  if (response.status === 404) {
    throw new Error(`没有这个 Nginx 版本：${version}`);
  }
  if (!response.ok) {
    throw new Error(`下载失败：${response.status} ${response.statusText}`);
  }
  await writeFile(zipPath, Buffer.from(await response.arrayBuffer()));

  const parent = path.dirname(nginxHome);
  await mkdir(parent, { recursive: true });
  await rm(nginxHome, { recursive: true, force: true });
  const extracted = await run("powershell.exe", [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-Command",
    `Expand-Archive -LiteralPath '${escapePs(zipPath)}' -DestinationPath '${escapePs(parent)}' -Force`,
  ]);
  await rm(zipPath, { force: true });
  if (extracted.code !== 0) {
    throw new Error(extracted.stderr || extracted.stdout || "解压 Nginx 失败");
  }
  if (!(await exists(path.join(nginxHome, "nginx.exe"))) || !(await exists(path.join(nginxHome, "conf", "nginx.conf")))) {
    throw new Error("压缩包里没有 nginx.exe 或 conf\\nginx.conf");
  }
  return nginxHome;
}

export function nginxHomeFor(version: string): string {
  return path.join(os.homedir(), ".yn-php-dev", "nginx", `nginx-${version}`);
}

function escapePs(value: string): string {
  return value.replaceAll("'", "''");
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}
