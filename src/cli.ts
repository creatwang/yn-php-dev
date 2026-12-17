#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import pc from "picocolors";
import { create } from "./commands/create.js";
import { init } from "./commands/init.js";
import { update } from "./commands/update.js";
import { log } from "./commands/log.js";
import { cancelled } from "./commands/prompt.js";
import { start } from "./commands/start.js";
import { stop } from "./commands/stop.js";

const packageJson = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../package.json"), "utf8"),
) as { version: string };

const program = new Command();
program
  .name("yn-php-dev")
  .description("用 Nginx 和 php-cgi 切换本地 PHP 项目")
  .version(packageJson.version, "-v, --version", "打印版本号");

program.command("init").description("下载 Nginx，并继续完成项目配置").action(init);
program.command("update").description("修改已经初始化的配置").action(update);
program.command("create").description("配置 Nginx 目录、项目和域名").action(create);
program.command("start").description("选择一个项目并启动，随后输出 Laravel 日志").action(start);
program.command("log").description("输出 Nginx 错误日志").action(log);
program.command("stop").description("停止 Nginx 和 php-cgi").action(stop);

program.parseAsync(process.argv).catch((error: unknown) => {
  if (cancelled(error)) return;
  const message = error instanceof Error ? error.message : String(error);
  console.error(pc.red(message));
  process.exitCode = 1;
});
