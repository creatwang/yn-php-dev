export function cleanEntry(value: string): string {
  return value.trim().replace(/^["']|["']$/g, "");
}

export function samePath(left: string, right: string): boolean {
  if (!left || !right) return false;
  return pathKey(left) === pathKey(right);
}

export function toNginxPath(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

export function siteUrl(host: string): string {
  return host ? `http://${host}` : "http://127.0.0.1";
}

export function isForcedHttps(host: string): boolean {
  return host.endsWith(".dev") || host.endsWith(".app");
}

function pathKey(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}
