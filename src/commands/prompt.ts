export function cancelled(error: unknown): boolean {
  return error instanceof Error && error.name === "ExitPromptError";
}
