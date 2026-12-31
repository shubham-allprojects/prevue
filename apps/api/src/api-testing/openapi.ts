export type OpenApiOperation = {
  method: string;
  path: string;
  requiredFields: string[];
};

export type OpenApiDocument = {
  operations: OpenApiOperation[];
};

export function parseOpenApiDocument(raw: string): OpenApiDocument {
  const parsed = JSON.parse(raw) as {
    paths?: Record<string, Record<string, OpenApiPathItem>>;
  };
  const operations: OpenApiOperation[] = [];

  for (const [path, methods] of Object.entries(parsed.paths ?? {})) {
    for (const [method, operation] of Object.entries(methods)) {
      if (method.startsWith('x-') || typeof operation !== 'object' || operation === null) {
        continue;
      }
      operations.push({
        method: method.toUpperCase(),
        path,
        requiredFields: readRequiredFields(operation),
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
