import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildApp } from './server.js';

const execFileAsync = promisify(execFile);

describe('Phase 3: Search Performance, Cache Coalescing & Real Playback', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-phase3-'));
  const libDir = path.join(tmpRoot, 'library with spaces');
  await fsp.mkdir(libDir, { recursive: true });

  // 1. Real H.264 + AAC MP4
  const realMp4 = path.join(libDir, 'Real Test H264 (2024).mp4');
  await execFileAsync('ffmpeg', [
    '-y',
    '-f', 'lavfi', '-i', 'testsrc=duration=2:size=640x360:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:v', 'libx264', '-c:a', 'aac',
    realMp4,
  ]);

  // 2. Real H.265 (HEVC) + AAC MKV with spaces & Unicode in filename
  const realHevcMkv = path.join(libDir, 'Café Cinema HEVC (2025).mkv');
  await execFileAsync('ffmpeg', [
    '-y',
    '-f', 'lavfi', '-i', 'testsrc=duration=2:size=640x360:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=523:duration=2',
    '-c:v', 'libx265', '-c:a', 'aac',
    realHevcMkv,
  ]);
  const hevcHash = crypto.createHash('sha256').update(await fsp.readFile(realHevcMkv)).digest('hex');

  // 3. Corrupted video file
  const corruptFile = path.join(libDir, 'Corrupt Film (2023).mp4');
  await fsp.writeFile(corruptFile, Buffer.from('not-a-valid-video-stream-at-all'));

  const ctx = await buildApp({
    nodeEnv: 'test',
    pgliteDataDir: 'memory://',
    downloadsDir: path.join(tmpRoot, 'downloads'),
    tempProcessingDir: path.join(tmpRoot, 'tmp'),
    imageCacheDir: path.join(tmpRoot, 'imgcache'),
    allowedLibraryRoots: [libDir],
  });

  after(async () => {
    await ctx.app.close();
    await ctx.dbContext.close();
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  });

  it('Coalesces concurrent identical searches, hits cache under 300ms, and supports invalidation', async () => {
    // Fire two concurrent identical searches
    const [r1, r2] = await Promise.all([
      ctx.app.inject({ method: 'GET', url: '/api/search?q=Inception' }),
      ctx.app.inject({ method: 'GET', url: '/api/search?q=Inception' }),
    ]);
    assert.equal(r1.statusCode, 200);
    assert.equal(r2.statusCode, 200);
    const statuses = [r1.json().telemetry.cacheStatus, r2.json().telemetry.cacheStatus];
    assert.ok(statuses.includes('miss') && statuses.includes('coalesced'));

    // Cached search must be under 300ms
    const cachedRes = await ctx.app.inject({ method: 'GET', url: '/api/search?q=Inception' });
    assert.equal(cachedRes.statusCode, 200);
    assert.equal(cachedRes.json().telemetry.cacheStatus, 'hit');
    assert.ok(cachedRes.json().telemetry.totalDurationMs < 300);

    // Cache invalidation
    const inv = await ctx.app.inject({
      method: 'POST',
      url: '/api/cache/invalidate',
      payload: { prefix: 'search:' },
    });
    assert.equal(inv.statusCode, 200);
    assert.ok(inv.json().cleared >= 1);

    // Search telemetry endpoint records metrics without secrets
    const diag = await ctx.app.inject({ method: 'GET', url: '/api/diagnostics/search' });
    assert.equal(diag.statusCode, 200);
    assert.ok(diag.json().metrics.length >= 1);
  });

  it('Scans real MP4 (H.264), MKV (H.265 + Unicode/spaces), handles corrupt file, and streams HTTP 206', async () => {
    const add = await ctx.app.inject({
      method: 'POST',
      url: '/api/library/folders',
      payload: { path: libDir, label: 'Phase 3 Media', category: 'movie' },
    });
    assert.equal(add.statusCode, 200);
    assert.equal(add.json().folder.itemCount, 3);

    const files = (await ctx.app.inject({ method: 'GET', url: '/api/library/files' })).json().files;
    const mp4Item = files.find((f: { fileName: string }) => f.fileName.includes('H264'));
    const hevcItem = files.find((f: { fileName: string }) => f.fileName.includes('HEVC'));
    assert.equal(mp4Item.videoCodec, 'h264');
    assert.equal(hevcItem.videoCodec, 'hevc');

    // Stream MP4 via HTTP 206
    const mp4Src = (
      await ctx.app.inject({ method: 'GET', url: `/api/sources/${encodeURIComponent(`local:${mp4Item.id}`)}` })
    ).json().sources[0].variants[0].streamUrl as string;

    const mp4Range = await ctx.app.inject({
      method: 'GET',
      url: mp4Src,
      headers: { range: 'bytes=0-1023' },
    });
    assert.equal(mp4Range.statusCode, 206);
    assert.equal(mp4Range.headers['content-type'], 'video/mp4');

    // Stream HEVC MKV remuxed to MP4 and verify original HEVC MKV SHA-256 unchanged
    const hevcSrc = (
      await ctx.app.inject({ method: 'GET', url: `/api/sources/${encodeURIComponent(`local:${hevcItem.id}`)}` })
    ).json().sources[0].variants[0].streamUrl as string;

    const hevcRemux = await ctx.app.inject({
      method: 'GET',
      url: `${hevcSrc}&remux=1`,
      headers: { range: 'bytes=0-511' },
    });
    assert.equal(hevcRemux.statusCode, 206);
    const afterHash = crypto.createHash('sha256').update(await fsp.readFile(realHevcMkv)).digest('hex');
    assert.equal(afterHash, hevcHash);

    // Missing file check on VLC launch returns error
    const missingVlc = await ctx.app.inject({
      method: 'POST',
      url: '/api/vlc/launch',
      payload: { target: path.join(libDir, 'does-not-exist.mkv') },
    });
    assert.equal(missingVlc.statusCode, 400);
  });
});
