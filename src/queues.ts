import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const skipDirs = new Set([
  "vendor",
  "node_modules",
  "storage",
  "public",
  ".git",
  ".idea",
  "bootstrap",
]);

const queuePatterns = [
  "->onQueue\\(\\s*(['\"])([^'\"\\r\\n]+)\\1",
  "\\$queue\\s*=\\s*(['\"])([^'\"\\r\\n]+)\\1",
];

export async function findQueueNames(projectRoot: string): Promise<string[]> {
  const names = new Set<string>();
  await walk(projectRoot, names);
  const listed = [...names].filter((name) => name !== "default").sort((left, right) => left.localeCompare(right));
  return ["default", ...listed];
}

export async function readQueueConnection(projectRoot: string): Promise<string | null> {
  let text: string;
  try {
    text = await readFile(path.join(projectRoot, ".env"), "utf8");
  } catch {
    return null;
  }
  const match = text.match(/^QUEUE_CONNECTION\s*=\s*(.*)$/m);
  if (!match) return null;
  const value = match[1].trim().replace(/^['"]|['"]$/g, "");
  return value || null;
}

async function walk(dir: string, names: Set<string>): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  await Promise.all(
    entries.map(async (entry) => {
      if (entry.name.startsWith(".")) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) return;
        await walk(full, names);
        return;
      }
      if (!entry.isFile() || !entry.name.endsWith(".php")) return;
      let text: string;
      try {
        text = await readFile(full, "utf8");
      } catch {
        return;
      }
      for (const source of queuePatterns) {
        for (const match of text.matchAll(new RegExp(source, "g"))) {
          const name = match[2].trim();
          if (name) names.add(name);
        }
      }
    }),
  );
}
