import { parseOpenApiDocument } from './openapi.js';

describe('parseOpenApiDocument', () => {
  it('returns no operations for invalid JSON or a non-object document', () => {
    expect(parseOpenApiDocument('not-json')).toEqual({ operations: [] });
    expect(parseOpenApiDocument('[]')).toEqual({ operations: [] });
    expect(parseOpenApiDocument('null')).toEqual({ operations: [] });
    expect(parseOpenApiDocument('"openapi"')).toEqual({ operations: [] });
  });

  it('reads GET operations from a valid document', () => {
    const document = parseOpenApiDocument(
      JSON.stringify({
        paths: {
          '/health': {
            get: {
              responses: {
                '200': {
                  content: {
                    'application/json': { schema: { required: ['ok'] } },
                  },
                },
              },
            },
          },
        },
      }),
    );
    expect(document.operations).toEqual([
      { method: 'GET', path: '/health', requiredFields: ['ok'] },
    ]);
  });
});
