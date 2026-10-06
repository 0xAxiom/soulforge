export type McpCacheScope = "public" | "private";

export interface McpResourceAnnotations {
  readonly lastModified?: string;
}

export interface McpResourceMeta {
  readonly cacheScope: McpCacheScope;
  readonly ttlMs?: number;
}

export interface McpResourceContent {
  uri: string;
  mimeType: string;
  text: string;
  _meta: Record<string, unknown>;
  annotations?: McpResourceAnnotations;
}

export interface McpResourceResponse {
  [key: string]: unknown;
  contents: McpResourceContent[];
}

export interface McpJsonResourceInput {
  readonly uri: string;
  readonly body: unknown;
  readonly cacheScope?: McpCacheScope;
  readonly ttlMs?: number;
  readonly annotations?: McpResourceAnnotations;
}

export interface McpMarkdownResourceInput {
  readonly uri: string;
  readonly text: string;
  readonly cacheScope?: McpCacheScope;
  readonly ttlMs?: number;
  readonly annotations?: McpResourceAnnotations;
}

export interface McpResourceNotFoundError extends Error {
  readonly code: "resource_not_found";
  readonly data: {
    readonly resourceKind: string;
    readonly resourceName: string;
    readonly cause: string;
  };
}

function contentWithMeta(input: {
  readonly uri: string;
  readonly mimeType: string;
  readonly text: string;
  readonly cacheScope: McpCacheScope;
  readonly ttlMs?: number;
  readonly annotations?: McpResourceAnnotations;
}): McpResourceResponse {
  const content: McpResourceContent = {
    uri: input.uri,
    mimeType: input.mimeType,
    text: input.text,
    _meta: {
      cacheScope: input.cacheScope,
      ...(input.ttlMs === undefined ? {} : { ttlMs: input.ttlMs }),
    },
    ...(input.annotations === undefined ? {} : { annotations: input.annotations }),
  };

  return { contents: [content] };
}

export function mcpJsonResource(input: McpJsonResourceInput): McpResourceResponse {
  return contentWithMeta({
    uri: input.uri,
    mimeType: "application/json",
    text: JSON.stringify(input.body, null, 2),
    cacheScope: input.cacheScope ?? "public",
    ...(input.ttlMs === undefined ? {} : { ttlMs: input.ttlMs }),
    ...(input.annotations === undefined ? {} : { annotations: input.annotations }),
  });
}

export function mcpMarkdownResource(input: McpMarkdownResourceInput): McpResourceResponse {
  return contentWithMeta({
    uri: input.uri,
    mimeType: "text/markdown",
    text: input.text,
    cacheScope: input.cacheScope ?? "private",
    ...(input.ttlMs === undefined ? {} : { ttlMs: input.ttlMs }),
    ...(input.annotations === undefined ? {} : { annotations: input.annotations }),
  });
}

export function mcpResourceNotFound(
  resourceKind: string,
  resourceName: string,
  cause: string
): McpResourceNotFoundError {
  const error = new Error(`${resourceKind} '${resourceName}' not found: ${cause}`) as McpResourceNotFoundError;
  Object.defineProperty(error, "code", { value: "resource_not_found", enumerable: true });
  Object.defineProperty(error, "data", {
    value: { resourceKind, resourceName, cause },
    enumerable: true,
  });
  return error;
}
