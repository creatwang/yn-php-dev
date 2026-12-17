import { select } from "@inquirer/prompts";
import pc from "picocolors";
import { loadConfig } from "../config.js";
import { updateSiteRoot } from "../nginx.js";
import { startOrReloadNginx, startPhpCgi } from "../process.js";
import { siteUrl, toNginxPath } from "../text.js";
import { assertWindows } from "../windows.js";
import { cancelled } from "./prompt.js";

export async function start(): Promise<void> {
  assertWindows();
  const config = await loadConfig();
  if (!config) {
    throw new Error("还没有配置。请先执行 yn-php-dev create");
  }

  let name: string;
  try {
    name = await select({
      message: "选择要启动的项目",
      choices: config.projects.map((project) => ({
        name: project.name,
        value: project.name,
        description: project.publicDir,
      })),
    });
  } catch (error) {
    if (cancelled(error)) return;
    throw error;
  }

  const project = config.projects.find((item) => item.name === name);
  if (!project) throw new Error("没有找到所选项目");

  try {
    await updateSiteRoot(config.nginxDir, project.publicDir);
  } catch (error) {
    if (isMissing(error)) {
      throw new Error("还没有写入 Nginx 站点。请执行 yn-php-dev create，并确认写入。");
    }
    throw error;
  }

  await startPhpCgi(config.phpCgi);
  await startOrReloadNginx(config.nginxDir);

  console.log("");
  console.log(pc.green(`已启动 ${project.name}`));
  console.log(siteUrl(config.host));
  console.log(toNginxPath(project.publicDir));
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}
