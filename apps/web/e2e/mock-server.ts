import { createServer } from 'node:http';
import { MOCK_API_ORIGIN, MockPrevueApi } from './mock-api.ts';

const api = new MockPrevueApi();
const port = Number(process.env.MOCK_API_PORT ?? new URL(MOCK_API_ORIGIN).port);

const server = createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on('data', (chunk: Buffer) => {
    chunks.push(chunk);
  });
  request.on('end', () => {
    void api
      .handle(request.method ?? 'GET', request.url ?? '/', Buffer.concat(chunks).toString('utf8'))
      .then((result) => {
        response.writeHead(result.status, { 'content-type': result.contentType });
        response.end(result.body);
      })
      .catch((error: unknown) => {
        response.writeHead(500, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            message: error instanceof Error ? error.message : 'Mock API failed.',
          }),
        );
      });
  });
});

server.listen(port, '127.0.0.1');
