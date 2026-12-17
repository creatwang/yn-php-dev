import os from "node:os";
import path from "node:path";
import { configPath, loadConfig } from "../config.js";
import { assertWindows } from "../windows.js";

export async function printDevPaths(): Promise<void> {
  assertWindows();
  const home = path.join(os.homedir(), ".yn-php-dev");
  console.log(`php-dev 目录    ${home}`);
  console.log(`配置文件        ${configPath()}`);
  console.log(`Nginx 下载目录  ${path.join(home, "nginx")}`);

  try {
    const config = await loadConfig();
    console.log(`当前 Nginx       ${config ? config.nginxDir : "还没有配置"}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(message);
  }
}
