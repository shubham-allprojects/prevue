import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { decryptBackupBytes } from '../scripts/backup-crypto.js';
import {
  createBackup,
  encryptPlaintextBackup,
  recoverProductionData,
  REPO_ROOT,
  restoreBackup,
  verifyBackup,
} from '../scripts/backup-lib.js';
import { AppModule } from '../src/app.module.js';
import {
  getEvidenceDir,
  getEvidenceQuarantineDir,
  getPrevueDataDir,
  getSqliteDatabasePath,
} from '../src/database/storage-paths.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const API_ROOT = resolve(import.meta.dirname, '..');

describe('Backup and restore (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let workDir: string;
  let scanId: string;

  const backup = (afterSnapshot?: (attempt: number) => void) =>
    createBackup({
      dataDir: getPrevueDataDir(),
      databasePath: getSqliteDatabasePath(),
      destination: resolve(workDir, 'backups'),
      ...(afterSnapshot ? { afterSnapshot } : {}),
    });
  const backups = () =>
    existsSync(resolve(workDir, 'backups')) ? readdirSync(resolve(workDir, 'backups')) : [];

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    const application = await prisma.targetApplication.create({
      data: { name: 'Backup', baseUrl: 'https://example.com/backup' },
    });
    const scan = await prisma.scan.create({
      data: { targetApplicationId: application.id, status: 'completed', configSnapshot: '{}' },
    });
    scanId = scan.id;
    await prisma.evidence.createMany({
      data: ['page.json', 'lost.json'].map((name) => ({
        scanId,
        type: 'snapshot' as const,
        relativePath: `${scanId}/${name}`,
        sha256: 'test',
        byteSize: 11,
        contentType: 'application/json',
      })),
    });
    writeEvidence(getEvidenceDir(), scanId, 'page.json', '{"ok":true}');
    writeEvidence(getEvidenceDir(), scanId, 'lost.json', '{"lost":true}');
    writeEvidence(getEvidenceQuarantineDir(), 'batch/orphan', 'old.txt', 'quarantined');
  });

  beforeEach(() => {
    workDir = mkdtempSync(resolve(tmpdir(), 'prevue-backup-test-'));
  });

  afterEach(async () => {
    rmSync(workDir, { recursive: true, force: true });
    await prisma.scan.update({ where: { id: scanId }, data: { status: 'completed' } });
  });

  afterAll(async () => {
    await app.close();
  });

  it('backs up the database, evidence and quarantine, and restores them into a new folder', () => {
    const { directory, manifest } = backup();
    expect(manifest.formatVersion).toBe(2);
    expect(manifest.encryption).toBe('aes-256-gcm');
    expect(manifest.scanCount).toBe(1);
    expect(manifest.missingEvidence).toEqual([]);
    expect(readFileSync(resolve(directory, 'prevue.db')).subarray(0, 16).toString('utf8')).not.toBe(
      'SQLite format 3\0',
    );

    const target = resolve(workDir, 'restored');
    restoreBackup({ backup: directory, target, liveDataDir: getPrevueDataDir() });
    expect(readFileSync(resolve(target, 'evidence', scanId, 'page.json'), 'utf8')).toBe(
      '{"ok":true}',
    );
    expect(readFileSync(resolve(target, 'evidence', scanId, 'lost.json'), 'utf8')).toBe(
      '{"lost":true}',
    );
    expect(readFileSync(resolve(target, 'evidence-quarantine/batch/orphan/old.txt'), 'utf8')).toBe(
      'quarantined',
    );
    const restored = new DatabaseSync(resolve(target, 'prevue.db'), { readOnly: true });
    try {
      expect(restored.prepare('SELECT id, status FROM Scan').all()).toEqual([
        expect.objectContaining({ id: scanId, status: 'completed' }),
      ]);
    } finally {
      restored.close();
    }
  });

  it('encrypts an older unencrypted backup in place', () => {
    const { directory, manifest } = backup();
    for (const file of manifest.files) {
      const path = resolve(directory, file.path);
      writeFileSync(path, decryptBackupBytes(readFileSync(path)));
    }
    const plaintextManifest = {
      ...manifest,
      formatVersion: 1 as const,
      files: manifest.files.map((file) => {
        const contents = readFileSync(resolve(directory, file.path));
        return {
          path: file.path,
          byteSize: contents.byteLength,
          sha256: createHash('sha256').update(contents).digest('hex'),
        };
      }),
    };
    delete plaintextManifest.encryption;
    writeFileSync(
      resolve(directory, 'manifest.json'),
      `${JSON.stringify(plaintextManifest, null, 2)}\n`,
    );
    expect(readFileSync(resolve(directory, 'prevue.db')).subarray(0, 16).toString('utf8')).toBe(
      'SQLite format 3\0',
    );

    const encrypted = encryptPlaintextBackup(directory);
    expect(encrypted.formatVersion).toBe(2);
    expect(encrypted.encryption).toBe('aes-256-gcm');
    expect(readFileSync(resolve(directory, 'prevue.db')).subarray(0, 16).toString('utf8')).not.toBe(
      'SQLite format 3\0',
    );

    const target = resolve(workDir, 'from-encrypted');
    restoreBackup({ backup: directory, target, liveDataDir: getPrevueDataDir() });
    expect(existsSync(resolve(target, 'prevue.db'))).toBe(true);
  });

  it('creates a new folder every time and leaves earlier backups unchanged', () => {
    const first = backup();
    const second = backup();
    expect(second.directory).not.toBe(first.directory);
    expect(backups()).toHaveLength(2);
    expect(verifyBackup(first.directory)).toEqual(first.manifest);
  });

  it('starts again when data changes during the copy, and gives up without leaving a partial backup', () => {
    const attempts: number[] = [];
    const { directory } = backup((attempt) => {
      attempts.push(attempt);
      if (attempt === 1) {
        writeEvidence(getEvidenceDir(), scanId, 'late.json', '{"late":true}');
      }
    });
    expect(attempts).toEqual([1, 2]);
    expect(existsSync(resolve(directory, 'evidence', scanId, 'late.json'))).toBe(true);

    expect(() =>
      backup(() => {
        const writer = new DatabaseSync(getSqliteDatabasePath());
        writer
          .prepare('UPDATE Scan SET progressPercent = progressPercent + 1 WHERE id = ?')
          .run(scanId);
        writer.close();
      }),
    ).toThrow('kept changing');
    expect(backups()).toHaveLength(1);
  });

  it('refuses to run during a scan or write inside the project', async () => {
    await prisma.scan.update({ where: { id: scanId }, data: { status: 'running' } });
    expect(() => backup()).toThrow('queued or running');
    expect(backups()).toEqual([]);
    expect(() =>
      createBackup({
        dataDir: getPrevueDataDir(),
        databasePath: getSqliteDatabasePath(),
        destination: resolve(REPO_ROOT, 'backups'),
      }),
    ).toThrow('outside the Prevue project');
    expect(existsSync(resolve(REPO_ROOT, 'backups'))).toBe(false);
  });

  it('never restores over existing data or from a damaged backup', () => {
    const { directory } = backup();
    const liveDataDir = getPrevueDataDir();
    for (const target of [
      liveDataDir,
      resolve(liveDataDir, 'restored'),
      resolve(liveDataDir, '..'),
    ]) {
      expect(() => restoreBackup({ backup: directory, target, liveDataDir })).toThrow(
        'never overwritten',
      );
    }

    const occupied = resolve(workDir, 'occupied');
    writeEvidence(occupied, '.', 'keep.txt', 'keep');
    expect(() => restoreBackup({ backup: directory, target: occupied, liveDataDir })).toThrow(
      'already contains files',
    );
    expect(readFileSync(resolve(occupied, 'keep.txt'), 'utf8')).toBe('keep');

    writeFileSync(resolve(directory, 'evidence', scanId, 'page.json'), 'changed');
    const target = resolve(workDir, 'damaged');
    expect(() => restoreBackup({ backup: directory, target, liveDataDir })).toThrow('damaged');
    expect(existsSync(target)).toBe(false);
  });

  it('refuses a backup or restore when evidence listed in the database is missing', () => {
    const missingPath = resolve(getEvidenceDir(), scanId, 'lost.json');
    rmSync(missingPath, { force: true });
    try {
      expect(() => backup()).toThrow('Evidence listed in the database is missing');
      expect(backups()).toEqual([]);
    } finally {
      writeEvidence(getEvidenceDir(), scanId, 'lost.json', '{"lost":true}');
    }

    const { directory } = backup();
    const manifest = JSON.parse(readFileSync(resolve(directory, 'manifest.json'), 'utf8')) as {
      missingEvidence: string[];
    };
    manifest.missingEvidence = [`${scanId}/lost.json`];
    writeFileSync(resolve(directory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    expect(() => verifyBackup(directory)).toThrow('incomplete');
    expect(() =>
      restoreBackup({
        backup: directory,
        target: resolve(workDir, 'incomplete'),
        liveDataDir: getPrevueDataDir(),
      }),
    ).toThrow('incomplete');
  });

  it('recovers production data by moving the failed copy aside', () => {
    const { directory } = backup();
    const productionDir = resolve(workDir, 'production-data');
    cpSync(getPrevueDataDir(), productionDir, { recursive: true });
    writeFileSync(resolve(productionDir, 'marker.txt'), 'failed-migration');

    const recovered = recoverProductionData({ backup: directory, liveDataDir: productionDir });
    expect(recovered.liveDataDir).toBe(productionDir);
    expect(recovered.failedDir).not.toBeNull();
    expect(readFileSync(resolve(recovered.failedDir ?? '', 'marker.txt'), 'utf8')).toBe(
      'failed-migration',
    );
    expect(existsSync(resolve(productionDir, 'marker.txt'))).toBe(false);
    expect(readFileSync(resolve(productionDir, 'evidence', scanId, 'page.json'), 'utf8')).toBe(
      '{"ok":true}',
    );
    expect(existsSync(resolve(getPrevueDataDir(), 'prevue.db'))).toBe(true);
  });

  it('works through the command-line scripts', () => {
    const run = (...args: string[]) =>
      execFileSync(process.execPath, args, { cwd: API_ROOT, env: process.env, encoding: 'utf8' });
    const destination = resolve(workDir, 'backups');
    expect(run('scripts/backup.ts', '--dest', destination)).toContain(
      'Backup created and verified',
    );
    const target = resolve(workDir, 'from-cli');
    const output = run(
      'scripts/restore.ts',
      '--from',
      resolve(destination, backups()[0] ?? ''),
      '--to',
      target,
    );
    expect(output).toContain('was not changed');
    expect(existsSync(resolve(target, 'prevue.db'))).toBe(true);
  });
});

function writeEvidence(root: string, folder: string, name: string, contents: string): void {
  mkdirSync(resolve(root, folder), { recursive: true });
  writeFileSync(resolve(root, folder, name), contents);
}
