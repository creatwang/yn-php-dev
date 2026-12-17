import path from "node:path";
import { select } from "@inquirer/prompts";
import pc from "picocolors";
import { lanAddresses, publicAddress } from "../address.js";
import { loadConfig, type AppConfig } from "../config.js";
import { followFile } from "../follow.js";
import { updateSiteRoot } from "../nginx.js";
import { startOrReloadNginx, startPhpCgi, stopManaged } from "../process.js";
import { siteUrl, toNginxPath } from "../text.js";
import { assertWindows } from "../windows.js";
import { cancelled } from "./prompt.js";

const httpPort = 80;

export async function start(): Promise<void> {
  assertWindows();
  const config = await loadConfig();
  if (!config) {
    throw new Error("还没有配置。请先执行 php-dev create");
  }

  let name: string;
  try {
    name = await select({
      message: "选择要启动的项目",
      choices: config.projects.map((project) => ({
        name: project.name,
        value: project.name,
        description: project.publicDir,
      })),
    });
  } catch (error) {
    if (cancelled(error)) return;
    throw error;
  }

  const project = config.projects.find((item) => item.name === name);
  if (!project) throw new Error("没有找到所选项目");

  try {
    await updateSiteRoot(config.nginxDir, project.publicDir);
  } catch (error) {
    if (isMissing(error)) {
      throw new Error("还没有写入 Nginx 站点。请执行 php-dev create，并确认写入。");
    }
    throw error;
  }

  await startPhpCgi(config.phpCgi);
  await startOrReloadNginx(config.nginxDir);
  const externalIp = await publicAddress();
  printReady(config, project.name, project.publicDir, externalIp);

  const logFile = path.join(path.dirname(project.publicDir), "storage", "logs", "laravel.log");
  console.log("");
  console.log(`Laravel 日志  ${logFile}`);
  console.log("Ctrl+C 停止 Nginx 和 php-cgi");
  console.log("");

  const follower = followFile(logFile);
  let stopping = false;
  await new Promise<void>((resolve) => {
    process.once("SIGINT", () => {
      if (stopping) return;
      stopping = true;
      follower.stop();
      console.log("");
      console.log("正在停止...");
      void stopManaged(config.nginxDir, config.phpCgi).then((notes) => {
        for (const note of notes) console.log(note);
        console.log("已停止");
        resolve();
      });
    });
  });
}

function printReady(
  config: AppConfig,
  name: string,
  publicDir: string,
  externalIp: string,
): void {
  const lan = lanAddresses();
  console.log("");
  console.log(pc.green(`启动成功  ${name}`));
  console.log(`端口        ${httpPort}`);
  console.log(`虚拟域名    ${config.host ? siteUrl(config.host) : "未设置"}`);
  console.log(`IP          ${lan.length > 0 ? lan.map((ip) => `http://${ip}:${httpPort}`).join("  ") : "没有局域网地址"}`);
  console.log(`对外 IP     ${externalIp === "获取失败" ? externalIp : `http://${externalIp}:${httpPort}`}`);
  console.log(`localhost   http://localhost:${httpPort}`);
  console.log(`项目目录    ${toNginxPath(publicDir)}`);
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}
