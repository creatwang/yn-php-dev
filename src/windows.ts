export function assertWindows(): void {
  if (process.platform !== "win32") {
    throw new Error("pdev 第一版只支持 Windows");
  }
}
