import { open, stat } from "node:fs/promises";

export function followFile(
  file: string,
  options: { replayLines?: number } = {},
): { stop: () => void } {
  let position = 0;
  let started = false;
  let missing = false;
  let pending = "";
  let stopped = false;

  if (options.replayLines) {
    void readTail(file, options.replayLines).then((size) => {
      position = size;
      started = true;
    });
  }

  const timer = setInterval(() => {
    void tick();
  }, 300);

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };

  async function tick(): Promise<void> {
    if (stopped || (options.replayLines && !started)) return;
    try {
      const info = await stat(file);
      if (!started) {
        started = true;
        position = missing ? 0 : info.size;
        if (position === info.size) return;
      }
      if (info.size < position) position = 0;
      if (info.size === position) return;
      pending += await readRange(file, position, info.size - position);
      position = info.size;
      const parts = pending.split(/\r?\n/);
      pending = parts.pop() ?? "";
      for (const line of parts) console.log(line);
    } catch {
      if (!started) missing = true;
    }
  }
}

async function readTail(file: string, lines: number): Promise<number> {
  try {
    const info = await stat(file);
    const length = Math.min(info.size, 64 * 1024);
    const text = await readRange(file, info.size - length, length);
    const chunk = text.split(/\r?\n/).slice(-lines).join("\n");
    if (chunk.trim()) console.log(chunk);
    return info.size;
  } catch {
    return 0;
  }
}

async function readRange(file: string, start: number, length: number): Promise<string> {
  if (length <= 0) return "";
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, start);
    return buffer.toString("utf8");
  } finally {
    await handle.close();
  }
}
