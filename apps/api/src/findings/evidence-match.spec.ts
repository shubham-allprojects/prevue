import { evidenceMatchesFinding } from './evidence-match.js';

describe('finding evidence matching', () => {
  it('matches console findings to the route console log and screenshot only', () => {
    expect(
      evidenceMatchesFinding(
        'scan/console-http_127.0.0.1_56903_broken.json',
        'console.error',
        'http://127.0.0.1:56903/broken',
      ),
    ).toBe(true);
    expect(
      evidenceMatchesFinding(
        'scan/console.error-http_127.0.0.1_56903_broken.png',
        'console.error',
        'http://127.0.0.1:56903/broken',
      ),
    ).toBe(true);
    expect(
      evidenceMatchesFinding(
        'scan/network-GET-http_127.0.0.1_56903_broken.json',
        'console.error',
        'http://127.0.0.1:56903/broken',
      ),
    ).toBe(false);
  });

  it('matches API findings to the recorded exchange file', () => {
    expect(
      evidenceMatchesFinding(
        'scan/api.unexpected_status-GET_http_127.0.0.1_56903_api-fail.json',
        'api.unexpected_status',
        'GET http://127.0.0.1:56903/api-fail',
      ),
    ).toBe(true);
  });

  it('matches browser-prefixed observation files to the original finding', () => {
    expect(
      evidenceMatchesFinding(
        'scan/chromium-ui.broken_image-http_127.0.0.1_61452_ui.broken_image.json',
        'ui.broken_image',
        'http://127.0.0.1:61452/#ui.broken_image',
      ),
    ).toBe(true);
    expect(
      evidenceMatchesFinding(
        'scan/chromium-console.error-http_127.0.0.1_61452_.json',
        'console.error',
        'http://127.0.0.1:61452/',
      ),
    ).toBe(true);
  });
});
