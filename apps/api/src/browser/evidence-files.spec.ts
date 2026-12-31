import { resolveStoredEvidenceFile } from './evidence-files.js';

describe('stored evidence file resolution', () => {
  it('rejects empty paths and path traversal outside the evidence directory', () => {
    expect(resolveStoredEvidenceFile('')).toBeNull();
    expect(resolveStoredEvidenceFile('../package.json')).toBeNull();
    expect(resolveStoredEvidenceFile('..\\package.json')).toBeNull();
  });

  it('returns null when the stored file is missing', () => {
    expect(resolveStoredEvidenceFile('missing-scan/missing-file.png')).toBeNull();
  });
});
