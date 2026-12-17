export function assertWindows(): void {
  if (process.platform !== "win32") {
    throw new Error("php-dev 第一版只支持 Windows");
  }
}
