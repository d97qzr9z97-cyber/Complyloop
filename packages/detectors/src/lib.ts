import { MAX_CONTEXT_CHARS } from "@complyloop/shared";
import type { ScannedFile } from "./types.js";

export function clipContext(line: string): string {
  return line.trim().slice(0, MAX_CONTEXT_CHARS);
}

export function lineAt(file: ScannedFile, line: number): string {
  return file.content.split("\n")[line - 1] ?? "";
}

export function fileByPath(files: ScannedFile[], path: string): ScannedFile | undefined {
  return files.find((f) => f.path === path);
}

/** Lines [from, to] (1-indexed, clamped) around a location — the cheap stand-in
 * for enclosing-function analysis until we wire real AST scopes. */
export function windowAround(file: ScannedFile, line: number, radius: number): string {
  const lines = file.content.split("\n");
  const from = Math.max(0, line - 1 - radius);
  const to = Math.min(lines.length, line + radius);
  return lines.slice(from, to).join("\n");
}
