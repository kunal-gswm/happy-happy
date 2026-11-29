export interface ParsedM3UChannel {
  tvgId?: string;
  tvgName?: string;
  name: string;
  logoUrl?: string;
  groupTitle: string;
  language?: string;
  country?: string;
  streamUrl: string;
  catchupMode?: string;
  catchupSource?: string;
  catchupDays?: number;
  sortOrder: number;
}

export interface ParsedM3UResult {
  epgUrl?: string;
  channels: ParsedM3UChannel[];
  skippedCount: number;
  duplicateCount: number;
}

export interface ParsedXmltvChannel {
  id: string;
  displayName?: string;
  iconUrl?: string;
}

export interface ParsedXmltvProgram {
  channelId: string;
  channelName?: string;
  title: string;
  description?: string;
  category?: string;
  startTime: Date;
  endTime: Date;
}

export interface ParsedXmltvResult {
  channels: ParsedXmltvChannel[];
  programs: ParsedXmltvProgram[];
}
