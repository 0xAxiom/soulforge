import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export interface McpRoot {
  name: string;
  uri: string;
  path: string;
}

export interface ResolveMcpRootPathInput {
  requested_path: string;
  roots: readonly McpRoot[];
  default_root_name?: string;
}

export interface ResolveMcpRootPathOutput {
  root: McpRoot;
  absolute_path: string;
  relative_path: string;
}

function repoRoot(): string {
  return realpathSync(resolve(new URL("../../../..", import.meta.url).pathname));
}

function normalizeRootPath(path: string): string {
  return realpathSync(resolve(path));
}

function normalizeRequestedPath(path: string): string {
  return resolve(path);
}

function rootFromPath(path: string, index: number): McpRoot {
  const normalized = normalizeRootPath(path);
  return {
    name: index === 0 ? "workspace" : `workspace-${String(index + 1)}`,
    uri: pathToFileURL(normalized).href,
    path: normalized,
  };
}

export function configuredMcpRoots(envValue = process.env["SOULFORGE_MCP_ROOTS"]): McpRoot[] {
  const rawRoots = envValue
    ?.split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const roots = rawRoots && rawRoots.length > 0 ? rawRoots : [repoRoot()];
  return roots.map((path, index) => rootFromPath(path, index));
}

function isInsideRoot(rootPath: string, candidatePath: string): boolean {
  const rel = relative(rootPath, candidatePath);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function resolveMcpRootPath(input: ResolveMcpRootPathInput): ResolveMcpRootPathOutput {
  if (input.requested_path.trim() === "") {
    throw new Error("requested_path is required");
  }
  if (input.roots.length === 0) {
    throw new Error("at least one MCP root is required");
  }

  const roots = input.roots.map((root) => ({
    ...root,
    path: normalizeRootPath(root.path),
  }));
  const defaultRoot =
    roots.find((root) => root.name === input.default_root_name) ?? roots[0];
  if (defaultRoot === undefined) {
    throw new Error("at least one MCP root is required");
  }

  const requested = input.requested_path.startsWith("file://")
    ? new URL(input.requested_path).pathname
    : input.requested_path;
  const candidate = normalizeRequestedPath(isAbsolute(requested) ? requested : resolve(defaultRoot.path, requested));
  const matchingRoot = roots.find((root) => isInsideRoot(root.path, candidate));

  if (matchingRoot === undefined) {
    throw new Error(`Path is outside configured MCP roots: ${input.requested_path}`);
  }

  return {
    root: matchingRoot,
    absolute_path: candidate,
    relative_path: relative(matchingRoot.path, candidate) || ".",
  };
}
