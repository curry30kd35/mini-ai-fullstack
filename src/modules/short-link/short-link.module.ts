import { Module } from '@nestjs/common';
import { ShortLinkService } from './short-link.service';
import { ShortLinkController } from './short-link.controller';
import { ShortLinkRedirectController } from './short-link-redirect.controller';

@Module({
  controllers: [ShortLinkController, ShortLinkRedirectController],
  providers: [ShortLinkService],
})
export class ShortLinkModule {}