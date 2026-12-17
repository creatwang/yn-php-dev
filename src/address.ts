import os from "node:os";

export type LanAddress = {
  name: string;
  address: string;
};

export function lanAddresses(): LanAddress[] {
  const addresses: LanAddress[] = [];
  for (const [name, items] of Object.entries(os.networkInterfaces())) {
    for (const item of items ?? []) {
      if (item.family !== "IPv4" || item.internal) continue;
      addresses.push({ name, address: item.address });
    }
  }
  return addresses;
}

export async function publicAddress(): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch("https://api.ipify.org", { signal: controller.signal });
    if (!response.ok) return "获取失败";
    const text = (await response.text()).trim();
    return text || "获取失败";
  } catch {
    return "获取失败";
  } finally {
    clearTimeout(timer);
  }
}
