#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import pc from "picocolors";
import { addProject } from "./commands/add.js";
import { printDevPaths } from "./commands/paths.js";
import { create } from "./commands/create.js";
import { init } from "./commands/init.js";
import { update, updateDomain } from "./commands/update.js";
import { log } from "./commands/log.js";
import { cancelled } from "./commands/prompt.js";
import { queue } from "./commands/queue.js";
import { start } from "./commands/start.js";
import { stop } from "./commands/stop.js";

const packageJson = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../package.json"), "utf8"),
) as { version: string };

const program = new Command();
program
  .name("php-dev")
  .description("用 Nginx 和 php-cgi 切换本地 PHP 项目")
  .version(packageJson.version, "-v, --version", "打印版本号")
  .configureHelp({
    styleTitle: (text: string) => pc.bold(text),
    styleCommandText: (text: string) => pc.cyan(text),
    styleSubcommandText: (text: string) => pc.cyan(text),
    styleOptionText: (text: string) => pc.green(text),
    styleArgumentText: (text: string) => pc.yellow(text),
    styleDescriptionText: (text: string) => pc.dim(text),
  });

program.command("init").description("下载 Nginx，并继续完成项目配置").action(init);
program
  .command("update")
  .description("修改已经初始化的配置。只改域名：php-dev update -domain")
  .argument("[flag]")
  .allowUnknownOption()
  .action((flag?: string) => {
    if (flag === "-domain" || flag === "--domain") return updateDomain();
    if (flag) throw new Error("用法：php-dev update 或 php-dev update -domain");
    return update();
  });
program.command("create").description("配置 Nginx 目录、项目和域名").action(create);
program
  .command("dev")
  .description("选择一个项目并启动，随后输出 Laravel 日志")
  .option("-p, --port <port>", "php-cgi 监听端口。默认 4523，会记住上次的值")
  .action((options: { port?: string }) => start(options.port));
program
  .command("queue")
  .description("包装 Laravel 的 queue 命令。运行模式和驱动都由你输入")
  .argument("[mode]", "传给 artisan 的子命令，例如 work、listen，也可以是其他 queue 子命令")
  .argument("[connection]", "队列驱动，例如 redis、database，按项目实际配置填写")
  .action((mode?: string, connection?: string) => queue(mode, connection));
program.command("log").description("输出 Nginx 错误日志").action(log);
program.command("stop").description("停止 Nginx 和 php-cgi").action(stop);
program
  .command("add")
  .description("添加项目。用法：php-dev add -project")
  .argument("[flag]")
  .allowUnknownOption()
  .action((flag?: string) => {
    if (flag === "-project" || flag === "--project") return addProject();
    throw new Error("用法：php-dev add -project");
  });
program
  .command("config")
  .description("打印本机路径。用法：php-dev config -path")
  .argument("[flag]")
  .allowUnknownOption()
  .action((flag?: string) => {
    if (flag === "-path" || flag === "--path") return printDevPaths();
    throw new Error("用法：php-dev config -path");
  });

const args = process.argv.slice(2);
const queued = args[0]?.startsWith("queue:") ? args[0].slice("queue:".length) : undefined;
const pending = queued === undefined
  ? program.parseAsync(process.argv)
  : queue(queued, args[1]);

pending.catch((error: unknown) => {
  if (cancelled(error)) return;
  const message = error instanceof Error ? error.message : String(error);
  console.error(pc.red(message));
  process.exitCode = 1;
});
