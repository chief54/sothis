import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { BackupsService } from './backups.service';
import { Public } from '../common/decorators/public.decorator';
import { CronGuard } from '../common/guards/cron.guard';

/**
 * Hit once a day by Vercel's own Cron Job (see vercel.json's "crons" —
 * Vercel only ever sends GET). No tenant user is involved, so this route is
 * exempt from the global JwtAuthGuard via @Public() and locked behind
 * CronGuard's constant-time shared-secret check instead.
 */
@ApiTags('platform-backups')
@Controller('platform/backups')
@Public()
@UseGuards(CronGuard)
export class PlatformBackupsController {
  constructor(private readonly backups: BackupsService) {}

  @Get('run-scheduled')
  @ApiOperation({ summary: 'Back up every active, non-archived tenant' })
  runScheduled() {
    return this.backups.runScheduled();
  }
}
