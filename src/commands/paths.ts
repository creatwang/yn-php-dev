import os from "node:os";
import path from "node:path";
import { configPath, loadConfig } from "../config.js";
import { bad, field, hint } from "../style.js";
import { assertWindows } from "../windows.js";

export async function printDevPaths(): Promise<void> {
  assertWindows();
  const home = path.join(os.homedir(), ".yn-php-dev");
  console.log(field("php-dev 目录", home));
  console.log(field("配置文件", configPath()));
  console.log(field("Nginx 下载目录", path.join(home, "nginx")));

  try {
    const config = await loadConfig();
    console.log(field("当前 Nginx", config ? config.nginxDir : hint("还没有配置")));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(bad(message));
  }
}
