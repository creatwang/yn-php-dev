import path from "node:path";
import { cancel, intro, isCancel, log, select, spinner } from "@clack/prompts";
import { lanAddresses, publicAddress } from "../address.js";
import {
  fastcgiPortOf,
  httpPort,
  loadConfig,
  parseFastcgiPort,
  saveConfig,
  type AppConfig,
  type Project,
} from "../config.js";
import { followFile } from "../follow.js";
import { updateSiteFastcgi, updateSiteRoot } from "../nginx.js";
import { startOrReloadNginx, startPhpCgi, stopManagedSync } from "../process.js";
import { bad, field, fieldGap, good, hint, link, nameText, title, warn } from "../style.js";
import { siteUrl, toNginxPath } from "../text.js";
import { assertWindows } from "../windows.js";

export async function start(portArg?: string): Promise<void> {
  assertWindows();
  const externalIpPromise = publicAddress();
  const config = await loadConfig();
  if (!config) {
    throw new Error("还没有配置。请先执行 php-dev create");
  }

  const fastcgiPort = portArg === undefined
    ? parseFastcgiPort(String(fastcgiPortOf(config)))
    : parseFastcgiPort(portArg);
  if (config.fastcgiPort !== fastcgiPort) {
    config.fastcgiPort = fastcgiPort;
    await saveConfig(config);
  }

  intro("php-dev dev");
  const project = await chooseProject(config.projects);
  if (!project) return;

  const spin = spinner();
  const restoreExit = stopOnForcedExit(config.nginxDir, config.phpCgi, fastcgiPort);
  spin.start("正在启动 Nginx 和 php-cgi");
  try {
    await updateSiteRoot(config.nginxDir, project.publicDir);
    await updateSiteFastcgi(config.nginxDir, fastcgiPort);
    await startPhpCgi(config.phpCgi, fastcgiPort);
    await startOrReloadNginx(config.nginxDir);
    spin.stop("Nginx 和 php-cgi 已启动");
  } catch (error) {
    spin.stop("启动失败");
    if (isMissing(error)) {
      throw new Error("还没有写入 Nginx 站点。请执行 php-dev create，并确认写入。");
    }
    throw error;
  } finally {
    restoreExit();
    releaseTerminal();
  }

  const externalIp = await externalIpPromise;
  printReady(config, project.name, project.publicDir, externalIp, fastcgiPort);

  const logFile = path.join(path.dirname(project.publicDir), "storage", "logs", "laravel.log");
  console.log(field("Laravel 日志", logFile));
  console.log(hint("Ctrl+C 停止 Nginx 和 php-cgi"));
  console.log("");

  const follower = followFile(logFile);
  await new Promise<void>(() => {
    watchForStop(() => {
      follower.stop();
      shutdown(config.nginxDir, config.phpCgi, fastcgiPort);
    });
  });
}

function shutdown(nginxDir: string, phpCgi: string, fastcgiPort: number): void {
  releaseTerminal();
  console.log("");
  console.log(warn("正在停止..."));
  try {
    const notes = stopManagedSync(nginxDir, phpCgi, fastcgiPort);
    for (const note of notes) console.log(warn(note));
    console.log(good("已停止"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(bad(message));
  }
  process.exit(0);
}

function stopOnForcedExit(nginxDir: string, phpCgi: string, fastcgiPort: number): () => void {
  const original = process.exit.bind(process);
  let used = false;
  process.exit = ((code?: number) => {
    if (!used) {
      used = true;
      releaseTerminal();
      try {
        stopManagedSync(nginxDir, phpCgi, fastcgiPort);
      } catch {
        // 退出前能停多少算多少
      }
    }
    return original(code);
  }) as typeof process.exit;
  return () => {
    process.exit = original;
  };
}

function releaseTerminal(): void {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== "function") return;
  try {
    input.setRawMode(false);
  } catch {
    // 终端已经不在原始输入模式
  }
}

function watchForStop(stop: () => void): void {
  let stopping = false;
  const once = () => {
    if (stopping) return;
    stopping = true;
    stop();
  };
  process.on("SIGINT", once);
  process.stdin.on("data", (chunk: Buffer | string) => {
    const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
    if (text.includes("\u0003")) once();
  });
  process.stdin.resume();
}

async function chooseProject(projects: Project[]): Promise<Project | null> {
  const only = projects[0];
  if (projects.length === 1 && only) {
    log.info(`${only.name}  ${only.publicDir}`);
    return only;
  }
  const name = await select({
    message: "选择要启动的项目",
    options: projects.map((project) => ({
      value: project.name,
      label: project.name,
      hint: project.publicDir,
    })),
  });
  if (isCancel(name)) {
    cancel("已取消");
    return null;
  }
  const project = projects.find((item) => item.name === name);
  if (!project) throw new Error("没有找到所选项目");
  return project;
}

function printLan(lan: ReturnType<typeof lanAddresses>): void {
  if (lan.length === 0) {
    console.log(field("IP", hint("没有局域网地址")));
    return;
  }
  lan.forEach((item, index) => {
    const value = `${nameText(item.name)}  ${link(`http://${item.address}:${httpPort}`)}`;
    console.log(index === 0 ? field("IP", value) : `${fieldGap()}${value}`);
  });
}

function printReady(
  config: AppConfig,
  name: string,
  publicDir: string,
  externalIp: string,
  fastcgiPort: number,
): void {
  const lan = lanAddresses();
  const external = externalIp === "获取失败" ? warn(externalIp) : link(`http://${externalIp}:${httpPort}`);
  console.log("");
  console.log(title(`启动成功  ${name}`));
  console.log(field("端口", good(String(httpPort))));
  console.log(field("FastCGI", good(String(fastcgiPort))));
  console.log(field("虚拟域名", config.host ? link(siteUrl(config.host)) : hint("未设置")));
  printLan(lan);
  console.log(field("对外 IP", external));
  console.log(field("localhost", link(`http://localhost:${httpPort}`)));
  console.log(field("项目目录", toNginxPath(publicDir)));
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}
