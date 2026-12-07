import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BackupsController } from './backups.controller';
import { PlatformBackupsController } from './platform-backups.controller';
import { BackupsService } from './backups.service';

@Module({
  imports: [AuthModule],
  controllers: [BackupsController, PlatformBackupsController],
  providers: [BackupsService],
  exports: [BackupsService],
})
export class BackupsModule {}
