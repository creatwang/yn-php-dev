import { existsSync } from "node:fs";
import path from "node:path";
import {
  autocompleteMultiselect,
  cancel,
  intro,
  isCancel,
  log,
  outro,
  select,
  text,
} from "@clack/prompts";
import { loadConfig, saveConfig, type AppConfig, type Project } from "../config.js";
import { findQueueNames, readQueueConnection } from "../queues.js";
import { forward } from "../shell.js";
import { assertWindows } from "../windows.js";

const allQueues = "__all__";

export async function queue(modeArg?: string, connectionArg?: string): Promise<void> {
  assertWindows();
  const config = await loadConfig();
  if (!config) {
    throw new Error("还没有配置。请先执行 php-dev init");
  }

  intro("php-dev queue");
  const project = await chooseProject(config.projects);
  if (!project) return;

  const projectRoot = path.dirname(project.publicDir);
  const artisan = path.join(projectRoot, "artisan");
  const php = path.join(path.dirname(config.phpCgi), "php.exe");
  if (!existsSync(artisan)) {
    throw new Error(`这不是 Laravel 项目，找不到 artisan：${artisan}`);
  }
  if (!existsSync(php)) {
    throw new Error(`找不到 php.exe：${php}`);
  }

  const mode = await typedOrPrompt(modeArg, "运行模式", "work");
  if (!mode) return;
  const savedConnection = await readQueueConnection(projectRoot);
  const connection = await typedOrPrompt(connectionArg, "队列驱动", savedConnection ?? "redis", savedConnection ?? undefined);
  if (!connection) return;

  const names = await findQueueNames(projectRoot);
  const initialValues = rememberedPicks(config, project, names);
  if (initialValues.length > 0) {
    log.info(initialValues.includes(allQueues) ? "已勾选上次的 all" : `已勾选上次的 ${initialValues.length} 个队列`);
  }
  const picked = await autocompleteMultiselect<string>({
    message: "选择要启动的队列",
    placeholder: "输入字符过滤，上下移动，空格选中，回车开始",
    required: true,
    maxItems: 12,
    initialValues,
    options: [
      { value: allQueues, label: "all", hint: "一个进程处理下面全部队列" },
      ...names.map((name) => ({ value: name, label: name })),
    ],
  });
  if (isCancel(picked)) {
    cancel("已取消");
    return;
  }

  const selected = picked.includes(allQueues) ? names : names.filter((name) => picked.includes(name));
  await rememberPicks(config, project, picked.includes(allQueues) ? [allQueues] : selected);
  const comma = selected.find((name) => name.includes(","));
  if (comma) {
    throw new Error(`队列名里不能有逗号：${comma}`);
  }

  const args = ["artisan", artisanQueueCommand(mode), connection, `--queue=${selected.join(",")}`];
  log.step(`${path.basename(php)} ${args.join(" ")}`);
  log.info("前面的队列先处理。Ctrl+C 只停止队列，不停站点。");
  const code = await forward(php, args, projectRoot);
  if (code === 0) {
    outro("队列已停止");
    return;
  }
  outro(`队列进程已退出，代码 ${code}`);
}

function rememberedPicks(config: AppConfig, project: Project, names: string[]): string[] {
  const saved = config.queuePicks?.[projectKey(project.publicDir)] ?? [];
  if (saved.includes(allQueues)) return [allQueues];
  return saved.filter((name) => names.includes(name));
}

async function rememberPicks(config: AppConfig, project: Project, picks: string[]): Promise<void> {
  config.queuePicks = { ...config.queuePicks, [projectKey(project.publicDir)]: picks };
  await saveConfig(config);
}

function projectKey(publicDir: string): string {
  return path.resolve(publicDir).replaceAll("\\", "/").toLowerCase();
}

function artisanQueueCommand(mode: string): string {
  const name = mode.trim().replace(/^queue:/, "");
  if (!name) throw new Error("请输入运行模式");
  return `queue:${name}`;
}

async function typedOrPrompt(
  given: string | undefined,
  message: string,
  placeholder: string,
  initialValue?: string,
): Promise<string | null> {
  const typed = given?.trim();
  if (typed) return typed;
  const value = await text({
    message,
    placeholder,
    initialValue,
    validate: (input) => (input?.trim() ? undefined : "请输入"),
  });
  if (isCancel(value)) {
    cancel("已取消");
    return null;
  }
  return value.trim();
}

async function chooseProject(projects: Project[]): Promise<Project | null> {
  if (projects.length === 1) return projects[0];
  const name = await select({
    message: "选择 Laravel 项目",
    options: projects.map((project) => ({
      value: project.name,
      label: project.name,
      hint: project.publicDir,
    })),
  });
  if (isCancel(name)) {
    cancel("已取消");
    return null;
  }
  const project = projects.find((item) => item.name === name);
  if (!project) throw new Error("没有找到所选项目");
  return project;
}
