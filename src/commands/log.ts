import path from "node:path";
import { loadConfig } from "../config.js";
import { followFile } from "../follow.js";
import { hint, title } from "../style.js";
import { assertWindows } from "../windows.js";

export async function log(): Promise<void> {
  assertWindows();
  const config = await loadConfig();
  if (!config) {
    throw new Error("还没有配置。请先执行 php-dev create");
  }

  const file = path.join(config.nginxDir, "logs", "error.log");
  console.log(title("Nginx 错误日志"));
  console.log(file);
  console.log(hint("Ctrl+C 只停止查看，不会关闭 Nginx"));
  console.log("");

  const follower = followFile(file, { replayLines: 40 });
  await untilSignal();
  follower.stop();
}

function untilSignal(): Promise<void> {
  return new Promise((resolve) => {
    process.once("SIGINT", () => resolve());
  });
}
