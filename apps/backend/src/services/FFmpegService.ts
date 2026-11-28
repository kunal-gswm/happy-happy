import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AudioTrackInfo, VideoResolution } from '@happy-happy/shared';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

function resolveBundledBinary(kind: 'ffmpeg' | 'ffprobe'): string {
  const envKey = kind === 'ffmpeg' ? process.env.FFMPEG_PATH : process.env.FFPROBE_PATH;
  if (envKey?.trim()) return envKey.trim();

  const ext = os.platform() === 'win32' ? '.exe' : '';
  const resourcesPath = (process as unknown as { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) {
    const candidate = path.join(resourcesPath, 'bin', `${kind}${ext}`);
    if (fsSync.existsSync(candidate)) {
      return candidate;
    }
  }

  try {
    if (kind === 'ffmpeg') {
      const binPath = require('ffmpeg-static') as string | null;
      if (binPath) return binPath.replace('app.asar', 'app.asar.unpacked');
    } else {
      const mod = require('ffprobe-static') as { path?: string };
      if (mod?.path) return mod.path.replace('app.asar', 'app.asar.unpacked');
    }
  } catch {
    // Fall back to system PATH
  }
  return kind;
}

export interface MediaProbeResult {
  durationSeconds?: number;
  bitrateKbps?: number;
  width?: number;
  height?: number;
  resolution?: VideoResolution;
  videoCodec?: string;
  audioCodec?: string;
  hdrFormat?: 'HDR10' | 'HLG' | 'DolbyVision' | 'SDR';
  audioTracks: AudioTrackInfo[];
  subtitleStreams: Array<{ index: number; language?: string; title?: string; codec?: string }>;
  chapters: Array<{ title: string; startSeconds: number; endSeconds: number }>;
  formatName?: string;
}

function detectHdrFormat(colorTransfer?: string, sideDataList?: Array<{ side_data_type?: string }>): 'HDR10' | 'HLG' | 'DolbyVision' | 'SDR' {
  if (sideDataList?.some((d) => d.side_data_type?.toLowerCase().includes('dolby vision'))) {
    return 'DolbyVision';
  }
  if (colorTransfer === 'smpte2084') return 'HDR10';
  if (colorTransfer === 'arib-std-b67') return 'HLG';
  return 'SDR';
}

function heightToRes(height?: number): VideoResolution | undefined {
  if (!height) return undefined;
  if (height >= 2100) return '2160p';
  if (height >= 1400) return '1440p';
  if (height >= 1000) return '1080p';
  if (height >= 700) return '720p';
  if (height >= 550) return '576p';
  return '480p';
}

export class FFmpegService {
  private readonly ffmpegBin: string;
  private readonly ffprobeBin: string;

  constructor(private readonly tempDir: string) {
    this.ffmpegBin = resolveBundledBinary('ffmpeg');
    this.ffprobeBin = resolveBundledBinary('ffprobe');
  }

  async init(): Promise<void> {
    await fs.mkdir(this.tempDir, { recursive: true });
  }

  async checkAvailability(): Promise<{ ffmpeg: boolean; ffprobe: boolean }> {
    const check = async (bin: string) => {
      try {
        await execFileAsync(bin, ['-version'], { timeout: 3000 });
        return true;
      } catch {
        return false;
      }
    };
    const [ffmpeg, ffprobe] = await Promise.all([
      check(this.ffmpegBin),
      check(this.ffprobeBin),
    ]);
    return { ffmpeg, ffprobe };
  }

  async probeFile(filePath: string): Promise<MediaProbeResult> {
    const { stdout } = await execFileAsync(
      this.ffprobeBin,
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        '-show_chapters',
        filePath,
      ],
      { timeout: 15000, maxBuffer: 5 * 1024 * 1024 }
    );

    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string; format_name?: string; bit_rate?: string };
      streams?: Array<{
        index: number;
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        channels?: number;
        color_transfer?: string;
        side_data_list?: Array<{ side_data_type?: string }>;
        tags?: { language?: string; title?: string };
      }>;
      chapters?: Array<{
        start_time?: string;
        end_time?: string;
        tags?: { title?: string };
      }>;
    };

    const streams = parsed.streams || [];
    const videoStream = streams.find((s) => s.codec_type === 'video');
    const audioStreams = streams.filter((s) => s.codec_type === 'audio');
    const subtitleStreams = streams.filter((s) => s.codec_type === 'subtitle');

    const durationSeconds = parsed.format?.duration
      ? parseFloat(parsed.format.duration)
      : undefined;
    const rawBitrate = parsed.format?.bit_rate ? parseInt(parsed.format.bit_rate, 10) : undefined;
    const bitrateKbps = rawBitrate && Number.isFinite(rawBitrate) ? Math.round(rawBitrate / 1000) : undefined;

    return {
      durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : undefined,
      bitrateKbps,
      width: videoStream?.width,
      height: videoStream?.height,
      resolution: heightToRes(videoStream?.height),
      videoCodec: videoStream?.codec_name,
      audioCodec: audioStreams[0]?.codec_name,
      hdrFormat: videoStream
        ? detectHdrFormat(videoStream.color_transfer, videoStream.side_data_list)
        : undefined,
      audioTracks: audioStreams.map((a, idx) => ({
        index: idx,
        language: a.tags?.language,
        title: a.tags?.title || `Audio Track ${idx + 1}`,
        codec: a.codec_name || 'unknown',
        channels: a.channels,
      })),
      subtitleStreams: subtitleStreams.map((s) => ({
        index: s.index,
        language: s.tags?.language,
        title: s.tags?.title,
        codec: s.codec_name,
      })),
      chapters: (parsed.chapters || []).map((c, idx) => ({
        title: c.tags?.title || `Chapter ${idx + 1}`,
        startSeconds: parseFloat(c.start_time || '0') || 0,
        endSeconds: parseFloat(c.end_time || '0') || 0,
      })),
      formatName: parsed.format?.format_name,
    };
  }

  /**
   * Remuxes a compatible container (e.g., MKV with H.264/AAC) into MP4 inside an isolated temp directory
   * without modifying the original media file.
   */
  async remuxToMp4(inputPath: string): Promise<string> {
    await this.init();
    const hash = crypto.createHash('sha1').update(inputPath).digest('hex').slice(0, 12);
    const outPath = path.join(this.tempDir, `remux_${hash}.mp4`);

    try {
      await fs.access(outPath);
      return outPath;
    } catch {
      // Not cached yet
    }

    await execFileAsync(
      this.ffmpegBin,
      [
        '-y',
        '-i',
        inputPath,
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-movflags',
        '+faststart',
        outPath,
      ],
      { timeout: 120000 }
    );
    return outPath;
  }

  async extractSubtitleToVtt(inputPath: string, streamIndex: number): Promise<string> {
    await this.init();
    const hash = crypto
      .createHash('sha1')
      .update(`${inputPath}:${streamIndex}`)
      .digest('hex')
      .slice(0, 12);
    const outPath = path.join(this.tempDir, `sub_${hash}.vtt`);

    await execFileAsync(
      this.ffmpegBin,
      ['-y', '-i', inputPath, '-map', `0:${streamIndex}`, '-f', 'webvtt', outPath],
      { timeout: 30000 }
    );
    return fs.readFile(outPath, 'utf-8');
  }
}
