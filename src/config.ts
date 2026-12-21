import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

const projectSchema = z.object({
  name: z.string().min(1),
  publicDir: z.string().min(1),
});

export const defaultFastcgiPort = 4523;
export const httpPort = 80;
export const xdebugPort = 9003;

export const configSchema = z.object({
  nginxDir: z.string().min(1),
  nginxVersion: z.string().optional(),
  phpCgi: z.string().min(1),
  host: z.string(),
  projects: z.array(projectSchema).min(1),
  queuePicks: z.record(z.array(z.string())).optional(),
  fastcgiPort: z.number().int().min(1).max(65535).optional(),
});

export type Project = z.infer<typeof projectSchema>;
export type AppConfig = z.infer<typeof configSchema>;

export function configPath(): string {
  return path.join(os.homedir(), ".yn-php-dev", "config.json");
}

export function fastcgiPortOf(config?: Pick<AppConfig, "fastcgiPort"> | null): number {
  return config?.fastcgiPort ?? defaultFastcgiPort;
}

export function parseFastcgiPort(raw: string): number {
  const text = raw.trim();
  if (!/^\d+$/.test(text)) {
    throw new Error("端口必须是 1 到 65535 的整数");
  }
  const port = Number(text);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("端口必须是 1 到 65535 的整数");
  }
  if (port === httpPort) {
    throw new Error("80 是站点 HTTP 端口，不能给 php-cgi 用");
  }
  if (port === xdebugPort) {
    throw new Error("9003 是 Xdebug 端口，不能给 php-cgi 用");
  }
  return port;
}

export async function loadConfig(): Promise<AppConfig | null> {
  const file = configPath();
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(`配置文件不是合法的 JSON：${file}\n请重新执行 php-dev create`);
  }

  const parsed = configSchema.safeParse(data);
  if (!parsed.success) {
    throw new Error(`配置文件缺少必要字段：${file}\n请重新执行 php-dev create`);
  }
  return parsed.data;
}

export async function saveConfig(config: AppConfig): Promise<void> {
  const file = configPath();
  const current = await loadConfig().catch(() => null);
  const next: AppConfig = { ...config };
  if (!next.queuePicks && current?.queuePicks) next.queuePicks = current.queuePicks;
  if (next.fastcgiPort === undefined && current?.fastcgiPort !== undefined) {
    next.fastcgiPort = current.fastcgiPort;
  }
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(next, null, 2)}\n`, "utf8");
}

export function configExistsMessage(): string {
  return `已有配置 ${configPath()}，继续会覆盖它。`;
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}
