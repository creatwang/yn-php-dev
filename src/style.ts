import pc from "picocolors";

const labelWidth = 16;

export function field(label: string, value: string): string {
  return `${pc.dim(padLabel(label))} ${value}`;
}

export function fieldGap(): string {
  return " ".repeat(labelWidth + 1);
}

export function link(value: string): string {
  return pc.cyan(value);
}

export function good(value: string): string {
  return pc.green(value);
}

export function warn(value: string): string {
  return pc.yellow(value);
}

export function bad(value: string): string {
  return pc.red(value);
}

export function hint(value: string): string {
  return pc.dim(value);
}

export function title(value: string): string {
  return pc.bold(pc.green(value));
}

export function nameText(value: string): string {
  return pc.magenta(value);
}

function padLabel(label: string): string {
  const gap = Math.max(1, labelWidth - displayWidth(label));
  return label + " ".repeat(gap);
}

function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    width += code > 0xff ? 2 : 1;
  }
  return width;
}
