import crypto from 'node:crypto';
import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import type { Database } from '@happy-happy/db';
import { epgPrograms, epgSources } from '@happy-happy/db';
import type { EpgProgramDto, EpgSourceDto, IptvChannelDto } from '@happy-happy/shared';
import { IptvValidationService } from './IptvValidation.js';
import { parseXMLTV } from './XMLTVParser.js';

function toEpgSourceDto(row: typeof epgSources.$inferSelect): EpgSourceDto {
  return {
    id: row.id,
    name: row.name,
    sourceType: row.sourceType === 'file' ? 'file' : 'url',
    sourceValue: row.sourceValue,
    trustedLocal: row.trustedLocal,
    enabled: row.enabled,
    channelCount: row.channelCount,
    programCount: row.programCount,
    lastRefreshedAt: row.lastRefreshedAt?.toISOString(),
    lastError: row.lastError ?? undefined,
  };
}

function toProgramDto(row: typeof epgPrograms.$inferSelect): EpgProgramDto {
  return {
    id: row.id,
    epgSourceId: row.epgSourceId,
    channelId: row.channelId,
    channelName: row.channelName ?? undefined,
    title: row.title,
    description: row.description ?? undefined,
    category: row.category ?? undefined,
    startTime: row.startTime.toISOString(),
    endTime: row.endTime.toISOString(),
  };
}

export class EPGService {
  private windowCache: { expiresAt: number; programs: EpgProgramDto[] } | null = null;

  constructor(
    private readonly db: Database,
    private readonly validator = new IptvValidationService()
  ) {}

  invalidateCache(): void {
    this.windowCache = null;
  }

  async listSources(): Promise<EpgSourceDto[]> {
    const rows = await this.db.select().from(epgSources);
    return rows.map(toEpgSourceDto);
  }

  async addSource(input: {
    name?: string;
    sourceType: 'url' | 'file';
    sourceValue: string;
    trustedLocal?: boolean;
  }): Promise<EpgSourceDto> {
    const trustedLocal = Boolean(input.trustedLocal);
    if (input.sourceType === 'url') {
      await this.validator.validateUrl(input.sourceValue, trustedLocal);
    }
    const id = `epg:${crypto.createHash('sha1').update(`${input.sourceType}:${input.sourceValue}`).digest('hex').slice(0, 12)}`;
    const displayName = input.name?.trim() || (input.sourceType === 'url' ? new URL(input.sourceValue).hostname : 'Local XMLTV');

    await this.db
      .insert(epgSources)
      .values({
        id,
        name: displayName,
        sourceType: input.sourceType,
        sourceValue: input.sourceValue.trim(),
        trustedLocal,
        enabled: true,
      })
      .onConflictDoUpdate({
        target: epgSources.id,
        set: {
          name: displayName,
          trustedLocal,
          updatedAt: new Date(),
        },
      });

    return this.refreshSource(id);
  }

  async refreshSource(id: string): Promise<EpgSourceDto> {
    const rows = await this.db.select().from(epgSources).where(eq(epgSources.id, id));
    const src = rows[0];
    if (!src) throw new Error('EPG source not found');

    try {
      const xml =
        src.sourceType === 'file'
          ? await this.validator.readLocalTextSafe(src.sourceValue)
          : await this.validator.fetchTextSafe(src.sourceValue, { trustedLocal: src.trustedLocal });

      const parsed = parseXMLTV(xml);
      await this.db.delete(epgPrograms).where(eq(epgPrograms.epgSourceId, id));

      const BATCH_SIZE = 400;
      for (let i = 0; i < parsed.programs.length; i += BATCH_SIZE) {
        const chunk = parsed.programs.slice(i, i + BATCH_SIZE).map((p, idx) => ({
          id: `${id}:${i + idx}`,
          epgSourceId: id,
          channelId: p.channelId,
          channelName: p.channelName ?? null,
          title: p.title,
          description: p.description ?? null,
          category: p.category ?? null,
          startTime: p.startTime,
          endTime: p.endTime,
        }));
        if (chunk.length > 0) {
          await this.db.insert(epgPrograms).values(chunk);
        }
      }

      const now = new Date();
      await this.db
        .update(epgSources)
        .set({
          channelCount: parsed.channels.length,
          programCount: parsed.programs.length,
          lastRefreshedAt: now,
          lastError: null,
          updatedAt: now,
        })
        .where(eq(epgSources.id, id));

      this.invalidateCache();
      const updated = await this.db.select().from(epgSources).where(eq(epgSources.id, id));
      return toEpgSourceDto(updated[0]!);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'EPG refresh failed';
      await this.db
        .update(epgSources)
        .set({ lastError: msg, updatedAt: new Date() })
        .where(eq(epgSources.id, id));
      throw err;
    }
  }

  async removeSource(id: string): Promise<void> {
    await this.db.delete(epgSources).where(eq(epgSources.id, id));
    this.invalidateCache();
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    await this.db.update(epgSources).set({ enabled, updatedAt: new Date() }).where(eq(epgSources.id, id));
    this.invalidateCache();
  }

  private async getWindowPrograms(now: Date): Promise<EpgProgramDto[]> {
    if (this.windowCache && Date.now() < this.windowCache.expiresAt) {
      return this.windowCache.programs;
    }
    const enabledSources = await this.db.select().from(epgSources).where(eq(epgSources.enabled, true));
    if (enabledSources.length === 0) return [];

    const from = new Date(now.getTime() - 6 * 3600 * 1000);
    const to = new Date(now.getTime() + 24 * 3600 * 1000);
    const rows = await this.db
      .select()
      .from(epgPrograms)
      .where(
        and(
          inArray(epgPrograms.epgSourceId, enabledSources.map((s) => s.id)),
          gte(epgPrograms.endTime, from),
          lte(epgPrograms.startTime, to)
        )
      );

    const programs = rows.map(toProgramDto).sort((a, b) => a.startTime.localeCompare(b.startTime));
    this.windowCache = { expiresAt: Date.now() + 60 * 1000, programs };
    return programs;
  }

  async attachCurrentAndNext(channels: IptvChannelDto[], now = new Date()): Promise<IptvChannelDto[]> {
    const programs = await this.getWindowPrograms(now);
    if (programs.length === 0) return channels;

    const byChannelId = new Map<string, EpgProgramDto[]>();
    const byChannelName = new Map<string, EpgProgramDto[]>();
    for (const p of programs) {
      const idKey = p.channelId.toLowerCase();
      const arr = byChannelId.get(idKey) ?? [];
      arr.push(p);
      byChannelId.set(idKey, arr);

      if (p.channelName) {
        const nameKey = p.channelName.trim().toLowerCase();
        const narr = byChannelName.get(nameKey) ?? [];
        narr.push(p);
        byChannelName.set(nameKey, narr);
      }
    }

    const nowMs = now.getTime();
    return channels.map((ch) => {
      let matched = ch.tvgId ? byChannelId.get(ch.tvgId.toLowerCase()) : undefined;
      if (!matched && ch.tvgName) {
        matched = byChannelName.get(ch.tvgName.trim().toLowerCase());
      }
      if (!matched) {
        matched = byChannelName.get(ch.name.trim().toLowerCase());
      }
      if (!matched || matched.length === 0) return ch;

      let currentProgram: EpgProgramDto | null = null;
      let nextProgram: EpgProgramDto | null = null;
      for (const prog of matched) {
        const st = new Date(prog.startTime).getTime();
        const et = new Date(prog.endTime).getTime();
        if (st <= nowMs && et > nowMs) {
          currentProgram = prog;
        } else if (st > nowMs && !nextProgram) {
          nextProgram = prog;
        }
      }
      return { ...ch, currentProgram, nextProgram };
    });
  }

  async getChannelSchedule(
    channel: Pick<IptvChannelDto, 'tvgId' | 'tvgName' | 'name'>,
    now = new Date()
  ): Promise<EpgProgramDto[]> {
    const programs = await this.getWindowPrograms(now);
    const idKey = channel.tvgId?.toLowerCase();
    const tvgNameKey = channel.tvgName?.trim().toLowerCase();
    const nameKey = channel.name.trim().toLowerCase();

    const byId = idKey ? programs.filter((p) => p.channelId.toLowerCase() === idKey) : [];
    if (byId.length > 0) return byId;

    return programs.filter((p) => {
      const pName = p.channelName?.trim().toLowerCase();
      return Boolean(pName && (pName === tvgNameKey || pName === nameKey));
    });
  }
}
