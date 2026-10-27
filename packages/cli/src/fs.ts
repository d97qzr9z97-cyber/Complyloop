import { lstat, readFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

export class ScanPathBoundaryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScanPathBoundaryError";
  }
}

export class UnsafeDocumentPathError extends Error {
  constructor(path: string) {
    super(`refusing to analyze a symlink or non-regular document path: ${path}`);
    this.name = "UnsafeDocumentPathError";
  }
}

function isWithinRoot(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** Resolve a repository-relative file without following a symlink outside it. */
export function resolveWithinRoot(root: string, target: string): string {
  const realRoot = realpathSync(root);
  const lexical = resolve(realRoot, target);
  if (!isWithinRoot(realRoot, lexical))
    throw new ScanPathBoundaryError(`path escapes scan root: ${target}`);

  const realTarget = realpathSync(lexical);
  if (!isWithinRoot(realRoot, realTarget))
    throw new ScanPathBoundaryError(`symlink resolves outside scan root: ${target}`);
  return realTarget;
}

export async function readWithinRoot(root: string, target: string): Promise<string> {
  const path = resolveWithinRoot(root, target);
  const info = await lstat(path);
  if (!info.isFile()) throw new Error(`scan target is not a regular file: ${target}`);
  return readFile(path, "utf-8");
}

export async function assertRegularDocument(path: string): Promise<void> {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new UnsafeDocumentPathError(path);
}
