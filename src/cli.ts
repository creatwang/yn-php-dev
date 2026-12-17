#!/usr/bin/env node
import { Command } from "commander";
import pc from "picocolors";
import { create } from "./commands/create.js";
import { cancelled } from "./commands/prompt.js";
import { start } from "./commands/start.js";
import { stop } from "./commands/stop.js";

const program = new Command();
program
  .name("yn-php-dev")
  .description("用 Nginx 和 php-cgi 切换本地 PHP 项目")
  .version("0.1.0");

program.command("create").description("配置 Nginx 目录、项目和域名").action(create);
program.command("start").description("选择一个项目并启动").action(start);
program.command("stop").description("停止 Nginx 和 php-cgi").action(stop);

program.parseAsync(process.argv).catch((error: unknown) => {
  if (cancelled(error)) return;
  const message = error instanceof Error ? error.message : String(error);
  console.error(pc.red(message));
  process.exitCode = 1;
});
