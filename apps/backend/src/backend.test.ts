import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from './server.js';
import { assertSafeRemoteUrl } from './security/ssrfGuard.js';
import { convertSrtToVtt } from './services/SubtitleService.js';

describe('Backend Integration Suite', async () => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'hh-test-'));
  const libDir = path.join(tmpRoot, 'library');
  await fs.mkdir(libDir, { recursive: true });
  const sampleVideo = path.join(libDir, 'Night of the Living Dead (1968).mp4');
  await fs.writeFile(sampleVideo, Buffer.from('00000018ftypmp4200000000mp42isom'));

  const ctx = await buildApp({
    nodeEnv: 'test',
    pgliteDataDir: 'memory://',
    downloadsDir: path.join(tmpRoot, 'downloads'),
    tempProcessingDir: path.join(tmpRoot, 'tmp'),
    imageCacheDir: path.join(tmpRoot, 'imgcache'),
    allowedLibraryRoots: [tmpRoot],
  });

  after(async () => {
    await ctx.app.close();
    await ctx.dbContext.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('GET /api/health returns ok and detects FFmpeg & VLC', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.appName, 'HAPPY HAPPY');
    assert.equal(typeof body.vlc.detected, 'boolean');
    assert.equal(typeof body.ffmpeg.ffmpeg, 'boolean');
  });

  it('Auth register, login, and watchlist flow works', async () => {
    const reg = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'alice@example.com', username: 'alice', password: 'password123' },
    });
    assert.equal(reg.statusCode, 200);
    const { token } = reg.json();
    assert.ok(token);

    const addWl = await ctx.app.inject({
      method: 'POST',
      url: '/api/watchlist',
      headers: { Authorization: `Bearer ${token}` },
      payload: { id: 'archive:night_of_the_living_dead', title: 'Night of the Living Dead', category: 'movie' },
    });
    assert.equal(addWl.statusCode, 200);

    const wl = await ctx.app.inject({
      method: 'GET',
      url: '/api/watchlist',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(wl.statusCode, 200);
    assert.equal(wl.json().items.length, 1);
  });

  it('Local library scan, source resolution, and signed HTTP 206 range streaming work', async () => {
    const addFolder = await ctx.app.inject({
      method: 'POST',
      url: '/api/library/folders',
      payload: { path: libDir, label: 'Test Movies', category: 'movie' },
    });
    assert.equal(addFolder.statusCode, 200);
    assert.equal(addFolder.json().folder.itemCount, 1);

    const filesRes = await ctx.app.inject({ method: 'GET', url: '/api/library/files' });
    assert.equal(filesRes.statusCode, 200);
    const fileId = filesRes.json().files[0].id;

    const sourcesRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/sources/${encodeURIComponent(`local:${fileId}`)}`,
    });
    assert.equal(sourcesRes.statusCode, 200);
    const sourcesBody = sourcesRes.json();
    assert.ok(sourcesBody.sources.length >= 1);
    const streamUrl = sourcesBody.sources[0].variants[0].streamUrl as string;

    const rangeRes = await ctx.app.inject({
      method: 'GET',
      url: streamUrl,
      headers: { range: 'bytes=0-15' },
    });
    assert.equal(rangeRes.statusCode, 206);
    assert.equal(rangeRes.headers['content-range'], 'bytes 0-15/32');
  });

  it('SSRF guard blocks localhost and private IP addresses', async () => {
    await assert.rejects(() => assertSafeRemoteUrl('http://localhost:8080/secret'));
    await assert.rejects(() => assertSafeRemoteUrl('http://127.0.0.1:4000/api'));
    await assert.rejects(() => assertSafeRemoteUrl('http://192.168.1.1/admin'));
    await assert.rejects(() => assertSafeRemoteUrl('http://10.0.0.5/internal'));
  });

  it('SubtitleService converts SRT timestamps to WebVTT', () => {
    const srt = '1\n00:00:01,500 --> 00:00:04,000\nHello HAPPY HAPPY\n';
    const vtt = convertSrtToVtt(srt);
    assert.ok(vtt.startsWith('WEBVTT'));
    assert.ok(vtt.includes('00:00:01.500 --> 00:00:04.000'));
  });
});
