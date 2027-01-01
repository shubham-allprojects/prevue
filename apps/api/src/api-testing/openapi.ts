export type OpenApiOperation = {
  method: string;
  path: string;
  requiredFields: string[];
};

export type OpenApiDocument = {
  operations: OpenApiOperation[];
};

export function parseOpenApiDocument(raw: string): OpenApiDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { operations: [] };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { operations: [] };
  }

  const paths = (parsed as { paths?: unknown }).paths;
  if (paths === null || typeof paths !== 'object' || Array.isArray(paths)) {
    return { operations: [] };
  }

  const operations: OpenApiOperation[] = [];

  for (const [path, methods] of Object.entries(paths as Record<string, unknown>)) {
    if (methods === null || typeof methods !== 'object' || Array.isArray(methods)) {
      continue;
    }
    for (const [method, operation] of Object.entries(methods as Record<string, unknown>)) {
      if (method.startsWith('x-') || typeof operation !== 'object' || operation === null) {
        continue;
      }
      operations.push({
        method: method.toUpperCase(),
        path,
        requiredFields: readRequiredFields(operation as OpenApiPathItem),
      });
    }
  }

  return { operations };
}

export function validateRequiredFields(body: unknown, requiredFields: string[]): string[] {
  if (requiredFields.length === 0) {
    return [];
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return requiredFields;
  }

  const record = body as Record<string, unknown>;
  return requiredFields.filter((field) => !(field in record));
}

type OpenApiPathItem = {
  responses?: Record<
    string,
    {
      content?: Record<
        string,
        {
          schema?: {
            required?: string[];
            properties?: Record<string, unknown>;
          };
        }
      >;
    }
  >;
};

function readRequiredFields(operation: OpenApiPathItem): string[] {
  const success = operation.responses?.['200'] ?? operation.responses?.['201'];
  const schema =
    success?.content?.['application/json']?.schema ??
    success?.content?.['application/json; charset=utf-8']?.schema;
  return schema?.required ?? [];
}
