import pc from "picocolors";
import { loadConfig, saveConfig } from "../config.js";
import { assertWindows } from "../windows.js";
import { askOneProject } from "./create.js";

export async function addProject(): Promise<void> {
  assertWindows();
  const config = await loadConfig();
  if (!config) {
    throw new Error("还没有配置。请先执行 php-dev init");
  }

  const project = await askOneProject(config.projects);
  config.projects.push(project);
  await saveConfig(config);
  console.log(pc.green(`已添加项目 ${project.name}`));
  console.log(project.publicDir);
  console.log("启动这个项目：php-dev start");
}
