import { existsSync } from "node:fs";
import path from "node:path";
import { input } from "@inquirer/prompts";
import pc from "picocolors";
import { loadConfig, saveConfig } from "../config.js";
import { nginxConf, nginxExe, updateSiteHost } from "../nginx.js";
import { processesByExe } from "../process.js";
import { run } from "../shell.js";
import { cleanEntry, isForcedHttps, samePath, siteUrl } from "../text.js";
import { assertWindows } from "../windows.js";
import { configureAfterNginx } from "./create.js";
import { downloadNginx } from "./init.js";

export async function updateDomain(): Promise<void> {
  assertWindows();
  const current = await loadConfig();
  if (!current) {
    throw new Error("还没有初始化配置。请先执行 php-dev init");
  }

  const host = cleanEntry(
    await input({
      message: "虚拟域名，直接回车保持不变",
      default: current.host,
      validate: (value) => {
        const next = cleanEntry(value);
        if (!next) return true;
        if (!/^[a-z0-9.-]+$/i.test(next)) return "域名只能包含字母、数字、点和横线";
        return true;
      },
    }),
  );

  current.host = host;
  await updateSiteHost(current.nginxDir, host);
  await saveConfig(current);
  if ((await processesByExe(nginxExe(current.nginxDir))).length > 0) {
    const reload = await run(nginxExe(current.nginxDir), ["-s", "reload"], current.nginxDir);
    if (reload.code !== 0) {
      throw new Error(reload.stderr || reload.stdout || "nginx reload 失败");
    }
  }

  if (!host) {
    console.log(pc.green("已改为用 IP 访问"));
    console.log(siteUrl(""));
    return;
  }
  console.log(pc.green(`域名已改为 ${host}`));
  console.log(`浏览器地址：${siteUrl(host)}`);
  console.log(`hosts 需要有这一行：127.0.0.1 ${host}`);
  if (isForcedHttps(host)) {
    console.log(pc.yellow(`${host} 会被浏览器强制改成 HTTPS，当前只监听 80 端口，页面会打不开。`));
  }
}

export async function update(): Promise<void> {
  assertWindows();
  const current = await loadConfig();
  if (!current) {
    throw new Error("还没有初始化配置。请先执行 php-dev init");
  }

  console.log(pc.yellow("将修改现有配置。项目、域名和 PHP 路径都会重新确认。"));
  const entered = await input({
    message: "Nginx 版本号或本机目录，直接回车保持不变",
    default: current.nginxDir,
    validate: (value) => {
      const result = readNginxInput(value, current.nginxDir);
      return result.kind === "invalid" ? result.message : true;
    },
  }).then(cleanEntry);

  const choice = readNginxInput(entered, current.nginxDir);
  if (choice.kind === "invalid") throw new Error(choice.message);
  let nginxDir = current.nginxDir;
  let nginxVersion = current.nginxVersion;
  if (choice.kind === "version") {
    nginxDir = await downloadNginx(choice.version);
    nginxVersion = choice.version;
  } else if (choice.kind === "path") {
    nginxDir = choice.nginxDir;
    nginxVersion = versionFromDir(choice.nginxDir);
    console.log(`使用本机 Nginx：${nginxDir}`);
  }

  await configureAfterNginx(nginxDir, {
    ...(nginxVersion ? { nginxVersion } : {}),
    defaults: current,
    retryCommand: "php-dev update",
  });
}

function readNginxInput(value: string, currentDir: string) {
  const next = cleanEntry(value);
  if (!next || samePath(path.resolve(next), path.resolve(currentDir))) return { kind: "keep" as const };
  if (/^\d+\.\d+\.\d+$/.test(next)) return { kind: "version" as const, version: next };
  const dir = path.resolve(next);
  if (!existsSync(dir)) return { kind: "invalid" as const, message: `目录不存在：${dir}` };
  if (!existsSync(nginxExe(dir))) return { kind: "invalid" as const, message: `这里没有 nginx.exe：${dir}` };
  if (!existsSync(nginxConf(dir))) return { kind: "invalid" as const, message: `这里没有 conf\\nginx.conf：${dir}` };
  return { kind: "path" as const, nginxDir: dir };
}

function versionFromDir(nginxDir: string): string | undefined {
  return nginxDir.match(/nginx-(\d+\.\d+\.\d+)$/i)?.[1];
}
