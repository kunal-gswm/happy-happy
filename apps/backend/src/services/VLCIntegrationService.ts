import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import { promisify } from 'node:util';
import type { VlcStatus } from '@happy-happy/shared';

const execFileAsync = promisify(execFile);

export class VLCIntegrationService {
  constructor(private readonly configuredPath?: string) {}

  async detect(manualPath?: string): Promise<VlcStatus> {
    const platform = os.platform();
    const candidates: Array<{ path: string; method: string }> = [];

    if (manualPath) candidates.push({ path: manualPath, method: 'manual' });
    if (this.configuredPath) candidates.push({ path: this.configuredPath, method: 'env' });

    if (platform === 'win32') {
      candidates.push(
        { path: 'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe', method: 'windows-program-files' },
        { path: 'C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe', method: 'windows-program-files-x86' }
      );
      try {
        const { stdout } = await execFileAsync('reg', [
          'query',
          'HKLM\\SOFTWARE\\VideoLAN\\VLC',
          '/v',
          'InstallDir',
        ]);
        const match = stdout.match(/InstallDir\s+REG_SZ\s+(.+)/i);
        if (match?.[1]) {
          candidates.unshift({
            path: `${match[1].trim()}\\vlc.exe`,
            method: 'windows-registry',
          });
        }
      } catch {
        // Registry key not found
      }
    } else if (platform === 'linux') {
      candidates.push(
        { path: '/usr/bin/vlc', method: 'linux-usr-bin' },
        { path: '/usr/local/bin/vlc', method: 'linux-usr-local-bin' },
        { path: '/snap/bin/vlc', method: 'linux-snap' }
      );
      try {
        const { stdout } = await execFileAsync('which', ['vlc']);
        if (stdout.trim()) {
          candidates.unshift({ path: stdout.trim(), method: 'linux-path' });
        }
      } catch {
        // Not on PATH
      }
    } else if (platform === 'darwin') {
      candidates.push({
        path: '/Applications/VLC.app/Contents/MacOS/VLC',
        method: 'macos-applications',
      });
    }

    for (const c of candidates) {
      try {
        await fs.access(c.path);
        return {
          detected: true,
          executablePath: c.path,
          platform,
          detectionMethod: c.method,
        };
      } catch {
        // Continue checking
      }
    }

    // Check Flatpak on Linux
    if (platform === 'linux') {
      try {
        await execFileAsync('flatpak', ['info', 'org.videolan.VLC'], { timeout: 3000 });
        return {
          detected: true,
          executablePath: 'flatpak:org.videolan.VLC',
          platform,
          detectionMethod: 'linux-flatpak',
        };
      } catch {
        // No flatpak VLC
      }
    }

    return { detected: false, platform };
  }

  async launch(
    target: string,
    options: { startSeconds?: number; manualPath?: string; title?: string } = {}
  ): Promise<{ launched: boolean; executablePath: string }> {
    const status = await this.detect(options.manualPath);
    if (!status.detected || !status.executablePath) {
      throw new Error('VLC Media Player was not detected on this system');
    }

    // Validate target is either an http(s) URL or a local file path (never arbitrary shell flags)
    const isHttp = target.startsWith('http://') || target.startsWith('https://');
    if (!isHttp) {
      await fs.access(target);
    }

    const args: string[] = [];
    if (os.platform() === 'win32') {
      args.push('--intf=qt', '--no-qt-privacy-ask');
    }
    if (options.startSeconds && options.startSeconds > 1) {
      args.push(`--start-time=${Math.floor(options.startSeconds)}`);
    }
    if (options.title) {
      args.push(`--meta-title=${options.title}`);
    }
    args.push(target);

    if (status.executablePath === 'flatpak:org.videolan.VLC') {
      const child = spawn('flatpak', ['run', 'org.videolan.VLC', ...args], {
        detached: true,
        stdio: 'ignore',
        shell: false,
        windowsHide: false,
      });
      child.unref();
    } else {
      const child = spawn(status.executablePath, args, {
        detached: true,
        stdio: 'ignore',
        shell: false,
        windowsHide: false,
      });
      child.unref();
    }

    return { launched: true, executablePath: status.executablePath };
  }
}
