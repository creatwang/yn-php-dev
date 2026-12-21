import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { confirm, input, select } from "@inquirer/prompts";
import pc from "picocolors";
import {
  configExistsMessage,
  configPath,
  defaultFastcgiPort,
  fastcgiPortOf,
  loadConfig,
  saveConfig,
  type AppConfig,
  type Project,
} from "../config.js";
import {
  conflictingServerFiles,
  defaultServerHoldsPort80,
  nginxConf,
  nginxExe,
  syncNginx,
} from "../nginx.js";
import { findPhpCgi, killPortCommand, listenersOnManagedPorts } from "../process.js";
import { isForcedHttps, samePath, siteUrl } from "../text.js";
import { assertWindows } from "../windows.js";

interface Check {
  title: string;
  ok: boolean;
  lines: string[];
  commands?: string[];
}

export async function create(): Promise<void> {
  assertWindows();
  if (await readExisting()) console.log(pc.yellow(configExistsMessage()));
  await configureAfterNginx(await askNginxDir());
}

export async function configureAfterNginx(
  nginxDir: string,
  options: { nginxVersion?: string; defaults?: AppConfig; retryCommand?: string } = {},
): Promise<void> {
  const projects = await askProjects(options.defaults?.projects);
  const host = await askHost(options.defaults?.host);
  const phpCgi = await askPhpCgi(options.defaults?.phpCgi, Boolean(options.defaults));
  const config: AppConfig = {
    nginxDir,
    phpCgi,
    host,
    projects,
    fastcgiPort: options.defaults?.fastcgiPort ?? defaultFastcgiPort,
    ...(options.nginxVersion ? { nginxVersion: options.nginxVersion } : {}),
  };
  const retryCommand = options.retryCommand ?? "php-dev create";
  const checks = await inspect(config);
  printChecks(checks);

  const writeNginx = await confirm({
    message: "以上是否正确，现在写入 Nginx 配置？",
    default: checks.every((item) => item.ok),
  });

  await saveConfig(config);
  if (!writeNginx) {
    console.log(`配置已保存到 ${configPath()}`);
    console.log("Nginx 没有改动。");
    return;
  }

  const blocking = checks.filter((item) => !item.ok && item.title !== "域名");
  if (blocking.length > 0) {
    console.log("");
    console.log(pc.bgRed(pc.bold(" 没有写入 Nginx ")));
    console.log(pc.yellow("配置已经保存。下面这些检查还没通过，所以没有改 Nginx 文件。"));
    for (const item of blocking) printCheck(item);
    console.log(pc.yellow(`改完后重新执行 ${retryCommand}。`));
    console.log("");
    return;
  }

  try {
    await syncNginx(config);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(pc.red("Nginx 配置没有替换，已恢复原文件。"));
    console.log(message.trim());
    console.log(`配置已保存到 ${configPath()}`);
    return;
  }

  console.log(pc.green("Nginx 配置已写入。"));
  console.log(`站点文件：${path.join(nginxDir, "conf", "yn-php-dev.conf")}`);
  console.log(`访问地址：${siteUrl(host)}`);
  console.log("启动项目：php-dev dev");
}

async function askNginxDir(): Promise<string> {
  return input({
    message: "Nginx 目录（必填）",
    validate: (value) => {
      const dir = clean(value);
      if (!dir) return "请输入 Nginx 安装目录";
      if (!existsSync(dir)) return `目录不存在：${dir}`;
      if (!existsSync(nginxExe(dir))) return `这里没有 nginx.exe：${dir}`;
      if (!existsSync(nginxConf(dir))) return `这里没有 conf\\nginx.conf：${dir}`;
      return true;
    },
  }).then(clean);
}

async function askProjects(existing?: Project[]): Promise<Project[]> {
  if (!existing?.length) return collectProjects([]);
  if (existing.length === 1) {
    const edited = await askOneProject([], existing[0]);
    return collectProjects([edited]);
  }
  return collectProjects(await editProjects(existing.map((item) => ({ ...item }))));
}

async function editProjects(projects: Project[]): Promise<Project[]> {
  for (;;) {
    const picked = await select({
      message: "选择要重新填写的项目",
      choices: [
        ...projects.map((item) => ({
          name: item.name,
          value: item.name,
          description: item.publicDir,
        })),
        { name: "完成", value: "" },
      ],
    });
    if (!picked) return projects;
    const index = projects.findIndex((item) => item.name === picked);
    const others = projects.filter((_, itemIndex) => itemIndex !== index);
    projects[index] = await askOneProject(others, projects[index]);
  }
}

async function collectProjects(projects: Project[]): Promise<Project[]> {
  let adding = projects.length === 0;
  while (adding || (await confirm({ message: "继续添加下一个项目？", default: false }))) {
    projects.push(await askOneProject(projects));
    adding = false;
  }
  return projects;
}

export async function askOneProject(projects: Project[], current?: Project): Promise<Project> {
  const name = await input({
    message: "项目备注名（必填）",
    default: current?.name,
    validate: (value) => {
      const next = value.trim();
      if (!next) return "备注名不能为空";
      if (projects.some((item) => item.name === next)) return "备注名已存在";
      return true;
    },
  });
  const publicDir = await input({
    message: "public 目录（必填，里面要有 index.php）",
    default: current?.publicDir,
    validate: (value) => {
      const dir = clean(value);
      const result = validatePublicDir(dir);
      if (result !== true) return result;
      if (projects.some((item) => samePath(item.publicDir, dir))) return "这个 public 目录已经添加过";
      return true;
    },
  });
  const project = { name: name.trim(), publicDir: clean(publicDir) };
  console.log(`${project.name}  ${project.publicDir}`);
  return project;
}

export async function askHost(current?: string): Promise<string> {
  const host = clean(
    await input({
      message: "虚拟域名（可选，直接回车则使用 127.0.0.1）",
      default: current,
      validate: (value) => {
        const next = clean(value);
        if (!next) return true;
        if (!/^[a-z0-9.-]+$/i.test(next)) return "域名只能包含字母、数字、点和横线";
        return true;
      },
    }),
  );

  if (!host) {
    console.log("未设置域名，用 http://127.0.0.1 打开，不需要修改 hosts。");
    return "";
  }

  console.log(`浏览器地址：http://${host}`);
  console.log(`hosts 需要有这一行：127.0.0.1 ${host}`);
  console.log("这一版不修改 hosts，写入需要管理员权限。");
  if (isForcedHttps(host)) {
    console.log(pc.yellow(`${host} 会被浏览器强制改成 HTTPS，当前只监听 80 端口，页面会打不开。`));
  }
  return host;
}

async function askPhpCgi(current?: string, forceAsk = false): Promise<string> {
  const found = await findPhpCgi();
  if (!forceAsk && found && existsSync(found)) return found;
  if (!found && !current) console.log("PATH 里没有找到 php-cgi.exe。");

  return input({
    message: "php-cgi.exe 完整路径（必填）",
    default: current && existsSync(current) ? current : found ?? undefined,
    validate: (value) => {
      const file = resolvePhpCgi(clean(value));
      if (!file) return "请输入 php-cgi.exe 的路径";
      if (!existsSync(file)) return `文件不存在：${file}`;
      return true;
    },
  }).then((value) => resolvePhpCgi(clean(value)) ?? clean(value));
}

async function inspect(config: AppConfig): Promise<Check[]> {
  const checks: Check[] = [];
  checks.push(inspectNginx(config.nginxDir));
  checks.push(...config.projects.map(inspectProject));
  checks.push(inspectHost(config));
  checks.push(await inspectConflicts(config));
  checks.push(inspectPhp(config.phpCgi));
  checks.push(await inspectPorts(config));
  return checks;
}

function inspectNginx(nginxDir: string): Check {
  if (!existsSync(nginxExe(nginxDir)) || !existsSync(nginxConf(nginxDir))) {
    return {
      title: "Nginx 目录",
      ok: false,
      lines: ["路径错误。重新执行 create，或改配置里的 nginx 路径。", nginxDir],
    };
  }
  return { title: "Nginx 目录", ok: true, lines: [nginxDir] };
}

function inspectProject(project: Project): Check {
  const index = path.join(project.publicDir, "index.php");
  if (!existsSync(index)) {
    return {
      title: `项目 ${project.name}`,
      ok: false,
      lines: [
        `当前路径：${project.publicDir}`,
        "应改为包含 index.php 的 public 目录。",
      ],
    };
  }
  return { title: `项目 ${project.name}`, ok: true, lines: [project.publicDir] };
}

function inspectHost(config: AppConfig): Check {
  const lines: string[] = [];
  let ok = true;
  if (!config.host) {
    lines.push("使用 http://127.0.0.1 ，不需要 hosts。");
    if (existsSync(nginxConf(config.nginxDir))) {
      const text = readFileSync(nginxConf(config.nginxDir), "utf8");
      if (defaultServerHoldsPort80(text)) {
        lines.push("用 IP 打开会进项目。http://localhost 仍是 Nginx 欢迎页。");
      }
    }
    return { title: "域名", ok: true, lines };
  }

  lines.push(`访问地址：http://${config.host}`);
  if (!hostsHas(config.host)) {
    ok = false;
    lines.push("hosts 里还没有这个域名，浏览器会找不到本机。");
    lines.push(`请手动加入：127.0.0.1 ${config.host}`);
  } else {
    lines.push("hosts 已指向 127.0.0.1 。");
  }
  if (isForcedHttps(config.host)) {
    ok = false;
    lines.push("这个后缀会被浏览器强制改成 HTTPS，当前只监听 80，页面会打不开。");
  }
  return { title: "域名", ok, lines };
}

async function inspectConflicts(config: AppConfig): Promise<Check> {
  if (!config.host) {
    return { title: "旧站点", ok: true, lines: ["使用 IP 访问，不按域名查找旧站点。"] };
  }
  const conflicts = await conflictingServerFiles(config.nginxDir, config.host);
  if (conflicts.length === 0) {
    return { title: "旧站点", ok: true, lines: ["没有其他配置声明这个域名。"] };
  }
  return {
    title: "旧站点",
    ok: false,
    lines: [
      `这些配置也声明了 ${config.host}：${conflicts.join("、")}`,
      "请求可能仍进入旧站点。请去掉旧的 include，或改掉旧的 server_name。",
    ],
  };
}

function inspectPhp(phpCgi: string): Check {
  if (!existsSync(phpCgi)) {
    return {
      title: "PHP",
      ok: false,
      lines: ["找不到 php-cgi.exe。请安装 PHP，或重新输入完整路径。", phpCgi],
    };
  }
  return { title: "PHP", ok: true, lines: [phpCgi] };
}

async function inspectPorts(config: AppConfig): Promise<Check> {
  const fastcgiPort = fastcgiPortOf(config);
  const listeners = await listenersOnManagedPorts(fastcgiPort);
  if (listeners.length === 0) {
    return { title: "端口", ok: true, lines: [`80 和 ${fastcgiPort} 都空闲。`] };
  }

  const lines: string[] = [];
  const commands: string[] = [];
  const seen = new Set<number>();
  let ok = true;
  for (const listener of listeners) {
    const ours =
      samePath(listener.exe, nginxExe(config.nginxDir)) ||
      samePath(listener.exe, config.phpCgi);
    const name = listener.name || "未知程序";
    if (ours) {
      lines.push(`${listener.port} 端口：${name} (PID ${listener.pid})，就是即将使用的程序。`);
    } else {
      ok = false;
      lines.push(`${listener.port} 端口被 ${name} (PID ${listener.pid}) 占用，站点起不来。`);
      if (!seen.has(listener.pid)) {
        seen.add(listener.pid);
        commands.push(killPortCommand(listener.pid));
      }
    }
  }
  return { title: "端口", ok, lines, commands };
}

function printChecks(checks: Check[]): void {
  console.log("");
  console.log(pc.bold("核对结果"));
  for (const check of checks) printCheck(check);
  console.log("");
}

function printCheck(check: Check): void {
  if (check.ok) {
    console.log(`${pc.green("通过")}  ${pc.bold(check.title)}`);
    for (const line of check.lines) console.log(pc.dim(`    ${line}`));
    return;
  }

  console.log(`${pc.bgRed(pc.bold(" 未通过 "))}  ${pc.bold(pc.red(check.title))}`);
  for (const line of check.lines) console.log(pc.yellow(`    ${line}`));
  for (const command of check.commands ?? []) {
    console.log(`    ${pc.bold("结束进程：")} ${pc.bold(pc.cyan(command))}`);
  }
}

function hostsHas(host: string): boolean {
  const hosts = readFileSync("C:\\Windows\\System32\\drivers\\etc\\hosts", "utf8");
  const escaped = host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^\\s*127\\.0\\.0\\.1\\s+${escaped}(\\s|$)`, "im").test(hosts);
}

function validatePublicDir(dir: string): true | string {
  if (!dir) return "请输入 public 目录";
  if (!existsSync(dir)) return `目录不存在：${dir}`;
  if (!existsSync(path.join(dir, "index.php"))) {
    return "这个目录里没有 index.php，请填写 public 目录";
  }
  return true;
}

function resolvePhpCgi(value: string): string | null {
  if (!value) return null;
  if (value.toLowerCase().endsWith("php-cgi.exe")) return value;
  const nested = path.join(value, "php-cgi.exe");
  if (existsSync(nested)) return nested;
  return value;
}

async function readExisting(): Promise<boolean> {
  try {
    return (await loadConfig()) !== null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(pc.yellow(message));
    return true;
  }
}

function clean(value: string): string {
  return value.trim().replace(/^["']|["']$/g, "");
}
