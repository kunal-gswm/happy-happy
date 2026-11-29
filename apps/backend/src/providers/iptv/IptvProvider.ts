import type { Database } from '@happy-happy/db';
import { ChannelService } from './ChannelService.js';
import { EPGService } from './EPGService.js';
import { IptvValidationService } from './IptvValidation.js';
import { PlaylistService } from './PlaylistService.js';

export class IptvProvider {
  readonly validator = new IptvValidationService();
  readonly epgService: EPGService;
  readonly playlistService: PlaylistService;
  readonly channelService: ChannelService;

  constructor(db: Database) {
    this.epgService = new EPGService(db, this.validator);
    this.playlistService = new PlaylistService(db, this.epgService, this.validator);
    this.channelService = new ChannelService(db, this.epgService);
  }
}
