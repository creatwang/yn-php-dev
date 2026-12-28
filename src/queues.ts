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

const queueLiteralPattern = "\\$queue\\s*=\\s*(['\"])([^'\"\\r\\n]+)\\1";
const onQueuePattern = /\bonQueue\s*\(([^)]*)\)/g;
const stringLiteralPattern = /(['"])([^'"\r\n]+)\1/g;
const classConstPattern = /(\\?[A-Za-z_][A-Za-z0-9_\\]*)::([A-Za-z_][A-Za-z0-9_]*)/g;
const namespacePattern = /\bnamespace\s+([^;{]+)/;
const classPattern = /\b(?:class|enum|trait)\s+([A-Za-z_][A-Za-z0-9_]*)/;
const constLiteralPattern = /\bconst\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(['"])([^'"\r\n]+)\2/g;
const constAliasPattern =
  /\bconst\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(\\?[A-Za-z_][A-Za-z0-9_\\]*)::([A-Za-z_][A-Za-z0-9_]*)/g;
const enumCasePattern = /\bcase\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(['"])([^'"\r\n]+)\2/g;

interface PhpFile {
  text: string;
  namespace: string;
  className: string;
  fqcn: string;
}

type ConstEntry =
  | { kind: "literal"; value: string }
  | { kind: "alias"; className: string; constName: string; fqcn: string };

interface ConstTable {
  byFqcn: Map<string, ConstEntry>;
  byShort: Map<string, ConstEntry[]>;
}

export async function findQueueNames(projectRoot: string): Promise<string[]> {
  const files = await readPhpFiles(projectRoot);
  const table = buildConstTable(files);
  const names = new Set<string>();

  for (const file of files) {
    collectLiteralQueues(file.text, names);
    collectOnQueueNames(file, table, names);
  }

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

async function readPhpFiles(dir: string): Promise<PhpFile[]> {
  const paths = await listPhpFiles(dir);
  const files: PhpFile[] = [];
  for (const file of paths) {
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch {
      continue;
    }
    const namespace = text.match(namespacePattern)?.[1].trim() ?? "";
    const className = text.match(classPattern)?.[1] ?? "";
    files.push({
      text,
      namespace,
      className,
      fqcn: namespace && className ? `${namespace}\\${className}` : className,
    });
  }
  return files;
}

async function listPhpFiles(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      files.push(...(await listPhpFiles(full)));
      continue;
    }
    if (entry.isFile() && entry.name.endsWith(".php")) files.push(full);
  }
  return files;
}

function buildConstTable(files: PhpFile[]): ConstTable {
  const table: ConstTable = { byFqcn: new Map(), byShort: new Map() };
  for (const file of files) {
    if (!file.className) continue;
    for (const match of file.text.matchAll(constLiteralPattern)) {
      rememberConst(table, file, match[1], { kind: "literal", value: match[3].trim() });
    }
    for (const match of file.text.matchAll(enumCasePattern)) {
      rememberConst(table, file, match[1], { kind: "literal", value: match[3].trim() });
    }
    for (const match of file.text.matchAll(constAliasPattern)) {
      rememberConst(table, file, match[1], {
        kind: "alias",
        className: match[2],
        constName: match[3],
        fqcn: file.fqcn,
      });
    }
  }
  return table;
}

function rememberConst(table: ConstTable, file: PhpFile, constName: string, entry: ConstEntry): void {
  if (file.fqcn) table.byFqcn.set(`${file.fqcn}::${constName}`, entry);
  const shortKey = `${file.className}::${constName}`;
  const current = table.byShort.get(shortKey) ?? [];
  current.push(entry);
  table.byShort.set(shortKey, current);
}

function collectLiteralQueues(text: string, names: Set<string>): void {
  for (const match of text.matchAll(new RegExp(queueLiteralPattern, "g"))) {
    const name = match[2].trim();
    if (name) names.add(name);
  }
}

function collectOnQueueNames(file: PhpFile, table: ConstTable, names: Set<string>): void {
  for (const match of file.text.matchAll(onQueuePattern)) {
    const arg = match[1];
    for (const literal of arg.matchAll(stringLiteralPattern)) {
      const name = literal[2].trim();
      if (name) names.add(name);
    }
    for (const constant of arg.matchAll(classConstPattern)) {
      for (const name of resolveConst(constant[1], constant[2], file.fqcn, table, new Set())) {
        names.add(name);
      }
    }
  }
}

function resolveConst(
  className: string,
  constName: string,
  currentFqcn: string,
  table: ConstTable,
  seen: Set<string>,
): string[] {
  const owner = className === "self" || className === "static" ? currentFqcn : className.replace(/^\\/, "");
  if (!owner) return [];

  const key = `${owner}::${constName}`;
  if (seen.has(key)) return [];
  seen.add(key);

  const entries = owner.includes("\\")
    ? [table.byFqcn.get(key)].filter((entry): entry is ConstEntry => Boolean(entry))
    : (table.byShort.get(key) ?? []);

  const values: string[] = [];
  for (const entry of entries) {
    if (entry.kind === "literal") {
      if (entry.value) values.push(entry.value);
      continue;
    }
    values.push(...resolveConst(entry.className, entry.constName, entry.fqcn, table, seen));
  }
  return values;
}
