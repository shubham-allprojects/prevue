const pageParams = [
  {
    name: 'page',
    in: 'query',
    schema: { type: 'integer', minimum: 1, default: 1 },
  },
  {
    name: 'limit',
    in: 'query',
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
  },
];

const errorResponse = {
  description: 'The request was rejected or could not be completed.',
  content: {
    'application/json': {
      schema: {
        type: 'object',
        properties: {
          statusCode: { type: 'integer' },
          message: {},
          error: { type: 'string' },
        },
      },
    },
  },
};

export const openApiDocument = {
  openapi: '3.0.3',
  info: {
    title: 'Prevue API',
    version: '0.0.1',
    description:
      'Local NestJS API for Prevue. List endpoints always return a page. Omitted page and limit default to page 1 and 10 items.',
  },
  servers: [{ url: 'http://localhost:3101' }],
  paths: {
    '/health': {
      get: {
        summary: 'Check application, database and storage health',
        responses: {
          '200': { description: 'The API and its local dependencies are available.' },
          '503': { description: 'The database or evidence storage is unavailable.' },
        },
      },
    },
    '/metrics': {
      get: {
        summary:
          'Read local request counts, error rates, durations, memory use, database size, query time and latest backup time',
        responses: { '200': { description: 'Current process metrics.' } },
      },
    },
    '/owner': {
      get: {
        summary: 'Read the stored owner identity',
        responses: {
          '200': {
            description: 'Owner name, label, publicDemo, and aiScanEnabled.',
          },
        },
      },
    },
    '/openapi.json': {
      get: {
        summary: 'Read this OpenAPI document',
        responses: { '200': { description: 'OpenAPI 3 document.' } },
      },
    },
    '/applications': {
      get: {
        summary: 'List target applications',
        parameters: pageParams,
        responses: {
          '200': { description: 'A page of applications.' },
          '400': errorResponse,
        },
      },
      post: {
        summary: 'Register a target application',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'baseUrl'],
                properties: {
                  name: { type: 'string', minLength: 1, maxLength: 80 },
                  baseUrl: { type: 'string' },
                  apiBaseUrl: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          '201': { description: 'The application was created.' },
          '400': errorResponse,
          '409': errorResponse,
        },
      },
    },
    '/scans': {
      get: {
        summary: 'List visible scans',
        parameters: [
          { name: 'applicationId', in: 'query', schema: { type: 'string' } },
          ...pageParams,
        ],
        responses: {
          '200': { description: 'A page of scan summaries.' },
          '400': errorResponse,
        },
      },
      post: {
        summary: 'Start a scan',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['applicationId'],
                properties: {
                  applicationId: { type: 'string' },
                  mode: { type: 'string', enum: ['standard', 'ai_advanced'] },
                  browser: { type: 'string', enum: ['chromium', 'firefox', 'webkit'] },
                  maxPages: { type: 'integer' },
                  maxDepth: { type: 'integer' },
                  navigationTimeoutMs: { type: 'integer' },
                  executionTimeoutMs: { type: 'integer' },
                  openApiUrl: { type: 'string' },
                  parentScanId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          '201': { description: 'The scan was queued.' },
          '400': errorResponse,
          '409': errorResponse,
        },
      },
    },
    '/scans/recycle-bin': {
      get: {
        summary: 'List recycled scans',
        parameters: pageParams,
        responses: { '200': { description: 'A page of recycled scans.' }, '400': errorResponse },
      },
    },
    '/scans/recycle-bin/count': {
      get: {
        summary: 'Count recycled scans',
        responses: { '200': { description: 'Recycle-bin total and version.' } },
      },
    },
    '/scans/{id}': {
      get: {
        summary: 'Read one scan',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'view', in: 'query', schema: { type: 'string', enum: ['full', 'status'] } },
          ...pageParams,
        ],
        responses: {
          '200': {
            description:
              'Status view returns a summary. Full view returns scan details with paginated routes, elements and test results.',
          },
          '404': errorResponse,
        },
      },
    },
    '/scans/{id}/pause': {
      post: {
        summary: 'Pause a running scan',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '201': { description: 'The scan is paused.' }, '409': errorResponse },
      },
    },
    '/scans/{id}/resume': {
      post: {
        summary: 'Resume a paused scan',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '201': { description: 'The scan resumed.' }, '409': errorResponse },
      },
    },
    '/scans/{id}/cancel': {
      post: {
        summary: 'Cancel an active scan',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '201': { description: 'The scan was cancelled.' }, '409': errorResponse },
      },
    },
    '/scans/{id}/retry': {
      post: {
        summary: 'Retry a failed scan',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '201': { description: 'The scan was queued again.' }, '409': errorResponse },
      },
    },
    '/scans/{id}/restore': {
      post: {
        summary: 'Restore a recycled scan',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '201': { description: 'The scan was restored.' }, '409': errorResponse },
      },
    },
    '/scans/{scanId}/report': {
      get: {
        summary: 'Read the readiness report',
        parameters: [{ name: 'scanId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description:
              'The stored report, including the scan browser (chromium, firefox, or webkit).',
          },
          '404': errorResponse,
        },
      },
    },
    '/scans/{scanId}/report.json': {
      get: {
        summary: 'Download the JSON report',
        parameters: [{ name: 'scanId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'JSON attachment.' } },
      },
    },
    '/scans/{scanId}/report.html': {
      get: {
        summary: 'Download the HTML report',
        parameters: [{ name: 'scanId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'HTML attachment.' } },
      },
    },
    '/scans/{scanId}/report.pdf': {
      get: {
        summary: 'Download the PDF report',
        parameters: [{ name: 'scanId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'PDF attachment.' } },
      },
    },
    '/findings': {
      get: {
        summary: 'List findings',
        parameters: [
          { name: 'scanId', in: 'query', schema: { type: 'string' } },
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 200 } },
          { name: 'applicationId', in: 'query', schema: { type: 'string' } },
          {
            name: 'classification',
            in: 'query',
            schema: {
              type: 'string',
              enum: ['confirmed_defect', 'potential_issue', 'untested_area'],
            },
          },
          {
            name: 'severity',
            in: 'query',
            schema: {
              type: 'string',
              enum: ['critical', 'high', 'medium', 'low', 'informational'],
            },
          },
          {
            name: 'status',
            in: 'query',
            schema: { type: 'string', enum: ['open', 'resolved', 'reopened'] },
          },
          {
            name: 'module',
            in: 'query',
            schema: {
              type: 'string',
              enum: [
                'browser',
                'api',
                'cross_layer',
                'accessibility',
                'performance',
                'security',
                'ai',
              ],
            },
          },
          {
            name: 'comparison',
            in: 'query',
            schema: { type: 'string', enum: ['introduced', 'persistent', 'resolved'] },
          },
          {
            name: 'sortBy',
            in: 'query',
            schema: {
              type: 'string',
              enum: ['severity', 'createdAt', 'title', 'status', 'classification'],
            },
          },
          { name: 'sortOrder', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'] } },
          { name: 'view', in: 'query', schema: { type: 'string', enum: ['full', 'summary'] } },
          ...pageParams,
        ],
        responses: { '200': { description: 'A page of findings.' }, '400': errorResponse },
      },
    },
    '/findings/filter-options': {
      get: {
        summary: 'Read available finding filters for a scan',
        parameters: [{ name: 'scanId', in: 'query', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'Filter values present on the scan.' },
          '404': errorResponse,
        },
      },
    },
    '/findings/{id}': {
      get: {
        summary: 'Read one finding',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Finding detail.' }, '404': errorResponse },
      },
    },
    '/findings/{id}/evidence/{evidenceId}/file': {
      get: {
        summary: 'Download finding evidence',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'evidenceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'download', in: 'query', schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'Evidence file.' }, '404': errorResponse },
      },
    },
  },
};
