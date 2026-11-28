import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildApp } from './server.js';
import { signMediaToken, verifyMediaToken } from './security/signedUrl.js';
import { isPathWithinRoots } from './security/pathGuard.js';

const execFileAsync = promisify(execFile);

describe('Media Engine Hardening & Security Suite', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-harden-'));
  const libDir = path.join(tmpRoot, 'library');
  await fsp.mkdir(libDir, { recursive: true });

  const realMkv = path.join(libDir, 'Hardening Test (2025).mkv');
  await execFileAsync('ffmpeg', [
    '-y',
    '-f', 'lavfi', '-i', 'testsrc=duration=2:size=1280x720:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:v', 'libx264', '-c:a', 'aac',
    realMkv,
  ]);
  const originalHash = crypto
    .createHash('sha256')
    .update(await fsp.readFile(realMkv))
    .digest('hex');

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

  it('FFprobe extracts 720p, codecs, bitrate, SDR/HDR, and remuxing never modifies original MKV', async () => {
    const addRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/library/folders',
      payload: { path: libDir, label: 'Harden Lib', category: 'movie' },
    });
    assert.equal(addRes.statusCode, 200);

    const filesRes = await ctx.app.inject({ method: 'GET', url: '/api/library/files' });
    const file = filesRes.json().files[0];
    assert.equal(file.resolution, '720p');
    assert.equal(file.videoCodec, 'h264');
    assert.equal(file.audioCodec, 'aac');
    assert.equal(file.hdrFormat, 'SDR');

    const srcRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/sources/${encodeURIComponent(`local:${file.id}`)}`,
    });
    const streamUrl = srcRes.json().sources[0].variants[0].streamUrl as string;

    // Remuxed MP4 stream
    const remuxRes = await ctx.app.inject({
      method: 'GET',
      url: `${streamUrl}&remux=1`,
      headers: { range: 'bytes=0-31' },
    });
    assert.equal(remuxRes.statusCode, 206);
    assert.equal(remuxRes.headers['content-type'], 'video/mp4');

    // Original MKV file must remain byte-for-byte identical
    const afterHash = crypto
      .createHash('sha256')
      .update(await fsp.readFile(realMkv))
      .digest('hex');
    assert.equal(afterHash, originalHash);
  });

  it('HTTP range streaming handles 206, suffix ranges, 416 out-of-bounds, and expired signed tokens', async () => {
    const filesRes = await ctx.app.inject({ method: 'GET', url: '/api/library/files' });
    const file = filesRes.json().files[0];
    const srcRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/sources/${encodeURIComponent(`local:${file.id}`)}`,
    });
    const streamUrl = srcRes.json().sources[0].variants[0].streamUrl as string;

    // Valid suffix range
    const suffixRes = await ctx.app.inject({
      method: 'GET',
      url: streamUrl,
      headers: { range: 'bytes=-16' },
    });
    assert.equal(suffixRes.statusCode, 206);
    assert.equal(suffixRes.rawPayload.length, 16);

    // Out-of-bounds range -> 416
    const oobRes = await ctx.app.inject({
      method: 'GET',
      url: streamUrl,
      headers: { range: 'bytes=999999999-1000000000' },
    });
    assert.equal(oobRes.statusCode, 416);

    // Malformed range -> 416
    const badRes = await ctx.app.inject({
      method: 'GET',
      url: streamUrl,
      headers: { range: 'bytes=abc-def' },
    });
    assert.equal(badRes.statusCode, 416);

    // Expired token -> 403
    const expiredToken = signMediaToken(
      { fileId: file.id, exp: Date.now() - 1000 },
      ctx.config.signedUrlSecret
    );
    const expRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/playback/local/${encodeURIComponent(file.id)}?token=${encodeURIComponent(expiredToken)}`,
    });
    assert.equal(expRes.statusCode, 403);
    assert.equal(verifyMediaToken(expiredToken, ctx.config.signedUrlSecret), null);
  });

  it('Security boundaries block path traversal on inspect-file and VLC launch', async () => {
    assert.equal(isPathWithinRoots(path.join(libDir, '../secret.mkv'), [libDir]), false);

    const inspectOutside = await ctx.app.inject({
      method: 'POST',
      url: '/api/media/inspect-file',
      payload: { filePath: 'C:\\Windows\\System32\\notepad.exe' },
    });
    assert.equal(inspectOutside.statusCode, 403);

    const vlcOutside = await ctx.app.inject({
      method: 'POST',
      url: '/api/vlc/launch',
      payload: { target: 'C:\\Windows\\System32\\notepad.exe' },
    });
    assert.equal(vlcOutside.statusCode, 403);
  });

  it('Episodic TV queries never falsely match Internet Archive feature films', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/sources/${encodeURIComponent('tvmaze:169')}?season=1&episode=1`,
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.sources.length, 0);
    assert.ok(body.fallbackRecommendation);
  });
});
