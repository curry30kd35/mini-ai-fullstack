import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Req,
  UseGuards,
  ParseIntPipe,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { ShortLinkService } from './short-link.service';
import { CreateShortLinkDto } from './dto/create-short-link.dto';
import { UpdateShortLinkDto } from './dto/update-short-link.dto';
import { TrackEventDto } from './dto/track-event.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@Controller('api/v3/links')
export class ShortLinkController {
  constructor(private readonly shortLinkService: ShortLinkService) {}

  /**
   * 1. 公开漏斗埋点接口（H5 落地页匿名上报 PV/复制/点击事件）
   */
  @Post('track')
  @Throttle({ default: { limit: 180, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  track(@Body() dto: TrackEventDto, @Req() req: Request) {
    const ip =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.ip ||
      '';
    const ua = req.headers['user-agent'] || '';
    return this.shortLinkService.recordEvent(dto, ip, ua);
  }

  /**
   * 2. 获取我的短链列表与转化漏斗统计（需登录）
   */
  @Get()
  @UseGuards(JwtAuthGuard)
  findAll(@CurrentUser('id') userId: number) {
    return this.shortLinkService.findAllWithStats(userId);
  }

  /**
   * 3. 创建新短链卡片
   */
  @Post()
  @UseGuards(JwtAuthGuard)
  create(
    @CurrentUser('id') userId: number,
    @Body() dto: CreateShortLinkDto,
  ) {
    return this.shortLinkService.create(userId, dto);
  }

  /**
   * 4. 动态修改卡片文案、封面图、客服微信号池或熔断状态
   */
  @Patch(':id')
  @UseGuards(JwtAuthGuard)
  update(
    @CurrentUser('id') userId: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateShortLinkDto,
  ) {
    return this.shortLinkService.update(userId, id, dto);
  }

  /**
   * 5. 删除短链
   */
  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  remove(
    @CurrentUser('id') userId: number,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.shortLinkService.remove(userId, id);
  }
}