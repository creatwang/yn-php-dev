import pc from "picocolors";
import { loadConfig } from "../config.js";
import { stillRunning, stopManaged } from "../process.js";
import { assertWindows } from "../windows.js";

export async function stop(): Promise<void> {
  assertWindows();
  const config = await loadConfig();
  if (!config) {
    throw new Error("还没有配置，没有需要停止的进程。");
  }

  const notes = await stopManaged(config.nginxDir, config.phpCgi);
  const left = await stillRunning(config.nginxDir, config.phpCgi);
  console.log("");
  if (left.length === 0) {
    console.log(pc.green("Nginx 和 php-cgi 已停止"));
  } else {
    console.log(pc.yellow("还有进程在运行："));
    for (const item of left) {
      console.log(`  ${item.name} PID ${item.pid}`);
    }
  }
  for (const note of notes) console.log(note);
}
