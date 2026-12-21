import { copyFile, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fastcgiPortOf, type AppConfig } from "./config.js";
import { run } from "./shell.js";
import { toNginxPath } from "./text.js";

const siteFileName = "yn-php-dev.conf";

export function nginxExe(nginxDir: string): string {
  return path.join(nginxDir, "nginx.exe");
}

export function nginxConf(nginxDir: string): string {
  return path.join(nginxDir, "conf", "nginx.conf");
}

export function siteConf(nginxDir: string): string {
  return path.join(nginxDir, "conf", siteFileName);
}

export function renderSite(host: string, publicDir: string, fastcgiPort: number): string {
  const listen = "listen       80 default_server;";
  const serverName = projectServerName(host);
  const root = toNginxPath(publicDir);
  return [
    "server {",
    `    ${listen}`,
    `    server_name  ${serverName};`,
    "",
    `    root   ${root};`,
    "    index  index.php index.html;",
    "",
    "    client_max_body_size 32m;",
    "",
    "    location / {",
    "        try_files $uri $uri/ /index.php?$query_string;",
    "    }",
    "",
    "    location ~ \\.php$ {",
    `        fastcgi_pass   127.0.0.1:${fastcgiPort};`,
    "        fastcgi_index  index.php;",
    "        include        fastcgi.conf;",
    "    }",
    "",
    "    location ~ /\\. {",
    "        deny all;",
    "    }",
    "}",
    "",
  ].join("\r\n");
}

export function replaceRoot(conf: string, publicDir: string): string {
  const root = toNginxPath(publicDir);
  const pattern = /^([ \t]*root[ \t]+).+;/m;
  if (!pattern.test(conf)) {
    throw new Error("yn-php-dev.conf 里没有找到 root 配置");
  }
  return conf.replace(pattern, `$1${root.replaceAll("$", "$$")};`);
}

export function replaceFastcgiPass(conf: string, port: number): string {
  const pattern = /^([ \t]*fastcgi_pass[ \t]+).+;/m;
  if (!pattern.test(conf)) {
    throw new Error("yn-php-dev.conf 里没有找到 fastcgi_pass 配置");
  }
  return conf.replace(pattern, `$1127.0.0.1:${port};`);
}

export function defaultServerHoldsPort80(conf: string): boolean {
  return defaultServerPattern().test(conf);
}

export function releaseLocalhost(conf: string): string {
  return conf.replace(defaultServerPattern(), (match) =>
    match.replace(/server_name[ \t]+localhost/, "server_name  nginx-welcome"),
  );
}

function projectServerName(host: string): string {
  const names = host && host !== "localhost" ? [host, "localhost"] : ["localhost"];
  return names.join(" ");
}

export function moveDefaultServerOff80(conf: string): string {
  return conf.replace(defaultServerPattern(), (match) =>
    match.replace(/listen[ \t]+80[ \t]*;/, "listen       8088;"),
  );
}

export async function conflictingServerFiles(
  nginxDir: string,
  host: string,
): Promise<string[]> {
  if (!host) return [];
  const { readdir } = await import("node:fs/promises");
  const dir = path.join(nginxDir, "conf");
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }

  const hits: string[] = [];
  for (const name of names) {
    if (!name.endsWith(".conf") || name === siteFileName) continue;
    const file = path.join(dir, name);
    const text = await readFile(file, "utf8");
    if (serverNameHas(text, host)) hits.push(name);
  }
  return hits;
}

export async function syncNginx(config: AppConfig): Promise<void> {
  const mainFile = nginxConf(config.nginxDir);
  const siteFile = siteConf(config.nginxDir);
  const mainBackup = `${mainFile}.bak`;
  const siteBackup = `${siteFile}.bak`;

  const originalMain = await readFile(mainFile, "utf8");
  let originalSite: string | null = null;
  try {
    originalSite = await readFile(siteFile, "utf8");
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }

  await copyFile(mainFile, mainBackup);
  if (originalSite !== null) await copyFile(siteFile, siteBackup);

  const main = ensureInclude(releaseLocalhost(originalMain));
  const site = renderSite(config.host, config.projects[0].publicDir, fastcgiPortOf(config));

  try {
    await writeFile(mainFile, normalizeNewlines(main), "utf8");
    await writeFile(siteFile, site, "utf8");
    const test = await run(nginxExe(config.nginxDir), ["-t"], config.nginxDir);
    if (test.code !== 0) {
      throw new Error(test.stderr || test.stdout || "nginx -t 未通过");
    }
  } catch (error) {
    await writeFile(mainFile, originalMain, "utf8");
    if (originalSite === null) await rm(siteFile, { force: true });
    else await writeFile(siteFile, originalSite, "utf8");
    throw error;
  }
}

export async function updateSiteHost(nginxDir: string, host: string): Promise<void> {
  const siteFile = siteConf(nginxDir);
  const mainFile = nginxConf(nginxDir);
  const originalSite = await readFile(siteFile, "utf8");
  const originalMain = await readFile(mainFile, "utf8");
  if (!/^[ \t]*listen[ \t]+/m.test(originalSite) || !/^[ \t]*server_name[ \t]+/m.test(originalSite)) {
    throw new Error("yn-php-dev.conf 里没有找到域名配置");
  }

  const listenLine = "    listen       80 default_server;";
  const nameLine = `    server_name  ${projectServerName(host)};`;
  const site = originalSite
    .replace(/^[ \t]*listen[ \t]+.+;/m, listenLine)
    .replace(/^[ \t]*server_name[ \t]+.+;/m, nameLine);
  const main = releaseLocalhost(originalMain);

  try {
    await writeFile(siteFile, site, "utf8");
    if (main !== originalMain) await writeFile(mainFile, main, "utf8");
    const test = await run(nginxExe(nginxDir), ["-t"], nginxDir);
    if (test.code !== 0) {
      throw new Error(test.stderr || test.stdout || "nginx -t 未通过");
    }
  } catch (error) {
    await writeFile(siteFile, originalSite, "utf8");
    await writeFile(mainFile, originalMain, "utf8");
    throw error;
  }
}

export async function updateSiteRoot(
  nginxDir: string,
  publicDir: string,
): Promise<void> {
  const file = siteConf(nginxDir);
  const current = await readFile(file, "utf8");
  await writeFile(file, replaceRoot(current, publicDir), "utf8");
}

export async function updateSiteFastcgi(nginxDir: string, port: number): Promise<void> {
  const file = siteConf(nginxDir);
  const current = await readFile(file, "utf8");
  await writeFile(file, replaceFastcgiPass(current, port), "utf8");
}

function ensureInclude(conf: string): string {
  const lines = conf.split(/\r?\n/);
  const already = lines.some((line) => {
    const trimmed = line.trim();
    return (
      !trimmed.startsWith("#") && /include\s+yn-php-dev\.conf\s*;/.test(trimmed)
    );
  });
  if (already) return conf;

  const newline = conf.includes("\r\n") ? "\r\n" : "\n";
  const closeAt = conf.lastIndexOf("}");
  if (closeAt < 0) {
    throw new Error("nginx.conf 里没有找到 http 配置块的结束括号");
  }
  return `${conf.slice(0, closeAt)}    include yn-php-dev.conf;${newline}${conf.slice(closeAt)}`;
}

function serverNameHas(conf: string, host: string): boolean {
  const escaped = host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `^\\s*server_name\\s+[^;#]*\\b${escaped}\\b`,
    "im",
  );
  return pattern.test(conf);
}

function defaultServerPattern(): RegExp {
  return /^[ \t]*server[ \t]*\{[ \t]*\r?\n[ \t]*listen[ \t]+80[ \t]*;[ \t]*\r?\n[ \t]*server_name[ \t]+localhost[ \t]*;/m;
}

function normalizeNewlines(content: string): string {
  return content.replace(/\r?\n/g, "\r\n");
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}
