import { stat } from "node:fs/promises";
import pc from "picocolors";
import { loadConfig } from "../config.js";
import { assertWindows } from "../windows.js";
import { configureAfterNginx } from "./create.js";
import { askNginxVersion, downloadNginx, nginxHomeFor } from "./init.js";

export async function update(): Promise<void> {
  assertWindows();
  const current = await loadConfig();
  if (!current) {
    throw new Error("还没有初始化配置。请先执行 yn-php-dev init");
  }

  console.log(pc.yellow("将修改现有配置。项目、域名和 PHP 路径都会重新确认。"));
  const currentVersion = current.nginxVersion ?? versionFromDir(current.nginxDir);
  const entered = await askNginxVersion(false, currentVersion);
  const version = entered || currentVersion;
  const nginxDir = version && (version !== currentVersion || !(await nginxReady(version)))
    ? await downloadNginx(version)
    : current.nginxDir;

  await configureAfterNginx(nginxDir, {
    nginxVersion: version,
    defaults: current,
    retryCommand: "yn-php-dev update",
  });
}

function versionFromDir(nginxDir: string): string | undefined {
  return nginxDir.match(/nginx-(\d+\.\d+\.\d+)$/i)?.[1];
}

async function nginxReady(version: string): Promise<boolean> {
  try {
    await stat(`${nginxHomeFor(version)}\\nginx.exe`);
    return true;
  } catch {
    return false;
  }
}
