import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { ShortLinkService } from './short-link.service';

@Controller('s')
export class ShortLinkRedirectController {
  constructor(private readonly shortLinkService: ShortLinkService) {}

  /**
   * 公开短链落地页：GET /s/:code
   * 放宽限流至 120次/分钟，避免粉丝群多人同时点击被误拦截
   */
  @Get(':code')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async resolve(
    @Param('code') code: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    // 兼容 Render 代理，确保拿到真实的 https 域名协议
    const forwardedProto = (req.headers['x-forwarded-proto'] as string)
      ?.split(',')[0]
      ?.trim();
    const protocol = forwardedProto || req.protocol || 'https';
    const host = req.get('host');
    const originUrl = `${protocol}://${host}`;

    const { status, html } = await this.shortLinkService.resolveAndRenderHtml(
      code,
      originUrl,
    );

    res.status(status).setHeader('Content-Type', 'text/html; charset=utf-8').send(html);
  }
}