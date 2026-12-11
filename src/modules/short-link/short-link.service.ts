import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  CreateShortLinkDto,
  WechatPoolItemDto,
} from './dto/create-short-link.dto';
import { UpdateShortLinkDto } from './dto/update-short-link.dto';
import { TrackEventDto } from './dto/track-event.dto';

@Injectable()
export class ShortLinkService {
  constructor(private readonly prisma: PrismaService) {}

  private generateRandomCode(length = 6): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    let res = '';
    for (let i = 0; i < length; i++) {
      res += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return res;
  }

  async create(userId: number, dto: CreateShortLinkDto) {
    const jumpType = dto.jumpType || 'wecom_url';
    const pool = dto.wechatPool || [];

    if (jumpType === 'wechat_pool' && pool.length === 0) {
      throw new BadRequestException('选择顾问轮询兜底模式时，请至少填写 1 个顾问服务号！');
    }
    if ((jumpType === 'wecom_url' || jumpType === 'wxa_link') && !dto.wecomUrl) {
      throw new BadRequestException('选择企微获客链接或小程序跳转模式时，必须填写目标链接！');
    }

    const code = dto.code?.trim() || this.generateRandomCode(6);
    const exist = await this.prisma.shortLink.findUnique({ where: { code } });
    if (exist) {
      throw new ConflictException(`短码 "${code}" 已被占用，请更换一个`);
    }

    return this.prisma.shortLink.create({
      data: {
        code,
        title: dto.title.trim(),
        description: dto.description.trim(),
        coverImage: dto.coverImage.trim(),
        channel: dto.channel || 'douyin_group',
        jumpType,
        wecomUrl: dto.wecomUrl?.trim() || null,
        wechatPool: pool as unknown as Prisma.InputJsonValue,
        backupDomain: dto.backupDomain?.trim() || null,
        isActive: dto.isActive ?? true,
        userId,
      },
    });
  }

  async findAllWithStats(userId: number) {
    const links = await this.prisma.shortLink.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });

    if (links.length === 0) return [];

    const linkIds = links.map((l) => l.id);
    const allEvents = await this.prisma.linkEvent.findMany({
      where: { shortLinkId: { in: linkIds } },
      select: {
        shortLinkId: true,
        eventType: true,
        assignedWechat: true,
        clientEnv: true,
      },
    });

    return links.map((link) => {
      const events = allEvents.filter((e) => e.shortLinkId === link.id);
      const pv = events.filter((e) => e.eventType === 'pv').length;
      const copyCount = events.filter((e) => e.eventType === 'copy_wechat').length;
      const jumpCount = events.filter((e) => e.eventType === 'jump_click').length;
      const totalActions = copyCount + jumpCount;
      const conversionRate = pv > 0 ? Number(((totalActions / pv) * 100).toFixed(1)) : 0;

      const csDistribution: Record<string, number> = {};
      const envBreakdown: Record<string, number> = {};
      for (const ev of events) {
        if (ev.eventType === 'pv') {
          envBreakdown[ev.clientEnv] = (envBreakdown[ev.clientEnv] || 0) + 1;
          if (ev.assignedWechat) {
            csDistribution[ev.assignedWechat] = (csDistribution[ev.assignedWechat] || 0) + 1;
          }
        }
      }

      return {
        ...link,
        stats: {
          pv,
          copyCount,
          jumpCount,
          conversionRate,
          csDistribution,
          envBreakdown,
        },
      };
    });
  }

  async update(userId: number, id: number, dto: UpdateShortLinkDto) {
    const link = await this.prisma.shortLink.findUnique({ where: { id } });
    if (!link) throw new NotFoundException(`短链 ID ${id} 不存在`);
    if (link.userId !== userId) throw new ForbiddenException('无权修改他人创建的外链');

    const updateData: Prisma.ShortLinkUpdateInput = {
      ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
      ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
      ...(dto.coverImage !== undefined ? { coverImage: dto.coverImage.trim() } : {}),
      ...(dto.channel !== undefined ? { channel: dto.channel } : {}),
      ...(dto.jumpType !== undefined ? { jumpType: dto.jumpType } : {}),
      ...(dto.wecomUrl !== undefined ? { wecomUrl: dto.wecomUrl?.trim() || null } : {}),
      ...(dto.wechatPool !== undefined
        ? { wechatPool: dto.wechatPool as unknown as Prisma.InputJsonValue }
        : {}),
      ...(dto.backupDomain !== undefined
        ? { backupDomain: dto.backupDomain?.trim() || null }
        : {}),
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
    };

    return this.prisma.shortLink.update({
      where: { id },
      data: updateData,
    });
  }

  async remove(userId: number, id: number) {
    const link = await this.prisma.shortLink.findUnique({ where: { id } });
    if (!link) throw new NotFoundException(`短链 ID ${id} 不存在`);
    if (link.userId !== userId) throw new ForbiddenException('无权删除他人创建的外链');

    await this.prisma.shortLink.delete({ where: { id } });
    return { success: true, message: '短链删除成功' };
  }

  async recordEvent(dto: TrackEventDto, ip: string, userAgent: string) {
    const link = await this.prisma.shortLink.findUnique({
      where: { id: dto.shortLinkId },
      select: { id: true },
    });
    if (!link) return { ok: false };

    await this.prisma.linkEvent.create({
      data: {
        shortLinkId: dto.shortLinkId,
        eventType: dto.eventType,
        assignedWechat: dto.assignedWechat || null,
        clientEnv: dto.clientEnv || 'browser',
        ip: ip.slice(0, 64),
        userAgent: userAgent.slice(0, 500),
      },
    });
    return { ok: true };
  }

  async resolveAndRenderHtml(code: string, originUrl: string): Promise<{ status: number; html: string }> {
    const link = await this.prisma.shortLink.findUnique({
      where: { code },
    });

    if (!link || !link.isActive) {
      return {
        status: 404,
        html: `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>内容已下线</title><style>body{font-family:sans-serif;display:flex;height:100vh;align-items:center;justify-content:center;background:#f8fafc;color:#475569;margin:0}div{text-align:center;padding:24px}</style></head><body><div><h2>当前内容暂不可访问</h2><p>请返回原页面查看最新资讯</p></div></body></html>`,
      };
    }

    const pool = Array.isArray(link.wechatPool)
      ? (link.wechatPool as unknown as WechatPoolItemDto[])
      : [];

    let assignedCs: WechatPoolItemDto = {
      wechatId: 'service_01',
      nickname: '官方专属顾问',
      qrUrl: '',
    };

    if (pool.length > 0) {
      const updated = await this.prisma.shortLink.update({
        where: { id: link.id },
        data: { rotateIndex: { increment: 1 } },
        select: { rotateIndex: true },
      });
      const index = (updated.rotateIndex - 1) % pool.length;
      assignedCs = pool[index] || pool[0];
    }

    const canonicalUrl = `${originUrl}/s/${encodeURIComponent(link.code)}`;
    const fullCoverImage = link.coverImage.startsWith('http')
      ? link.coverImage
      : `${originUrl}${link.coverImage.startsWith('/') ? '' : '/'}${link.coverImage}`;

    // 若是企微获客助手链接（work.weixin.qq.com/ca/...），自动附加渠道归因参数 customer_channel
    let targetUrl = link.wecomUrl || '';
    if (link.jumpType === 'wecom_url' && targetUrl.includes('work.weixin.qq.com/ca/')) {
      const sep = targetUrl.includes('?') ? '&' : '?';
      const channelTag = `${link.channel}_${link.code}`.slice(0, 64);
      if (!targetUrl.includes('customer_channel=')) {
        targetUrl = `${targetUrl}${sep}customer_channel=${encodeURIComponent(channelTag)}`;
      }
    }

    const html = this.buildLandingHtml({
      linkId: link.id,
      title: link.title,
      description: link.description,
      coverImage: fullCoverImage,
      canonicalUrl,
      jumpType: link.jumpType,
      targetUrl,
      assignedWechatId: assignedCs.wechatId,
      assignedNickname: assignedCs.nickname || '专属服务顾问',
      assignedQrUrl: assignedCs.qrUrl || '',
    });

    return { status: 200, html };
  }

  private escapeHtml(str: string): string {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

 private buildLandingHtml(params: {
    linkId: number;
    title: string;
    description: string;
    coverImage: string;
    canonicalUrl: string;
    jumpType: string;
    targetUrl: string;
    assignedWechatId: string;
    assignedNickname: string;
    assignedQrUrl: string;
  }): string {
    const t = this.escapeHtml(params.title);
    const d = this.escapeHtml(params.description);
    const img = this.escapeHtml(params.coverImage);
    const url = this.escapeHtml(params.canonicalUrl);
    const csId = this.escapeHtml(params.assignedWechatId);
    const nick = this.escapeHtml(params.assignedNickname);
    const qr = this.escapeHtml(params.assignedQrUrl);

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <title>${t}</title>
  <meta name="description" content="${d}" />
  <link rel="shortcut icon" href="${img}" />
  <link rel="apple-touch-icon" href="${img}" />

  <meta property="og:type" content="article" />
  <meta property="og:title" content="${t}" />
  <meta property="og:description" content="${d}" />
  <meta property="og:image" content="${img}" />
  <meta property="og:url" content="${url}" />

  <meta itemprop="name" content="${t}" />
  <meta itemprop="description" content="${d}" />
  <meta itemprop="image" content="${img}" />

  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif;
      background: #f8fafc;
      color: #0f172a;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .box {
      width: 100%;
      max-width: 390px;
      background: #ffffff;
      border-radius: 20px;
      padding: 28px 22px;
      text-align: center;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
      border: 1px solid #e2e8f0;
    }
    .cover {
      width: 74px;
      height: 74px;
      border-radius: 16px;
      object-fit: cover;
      margin: 0 auto 14px;
      display: block;
      background: #e2e8f0;
    }
    .title { font-size: 18px; font-weight: 700; margin-bottom: 6px; }
    .sub { font-size: 13px; color: #64748b; margin-bottom: 20px; }
    .status-line {
      font-size: 13.5px;
      color: #2563eb;
      background: #eff6ff;
      padding: 10px 14px;
      border-radius: 10px;
      margin-bottom: 16px;
      font-weight: 600;
    }
    .btn-go {
      width: 100%;
      padding: 14px;
      border-radius: 12px;
      border: none;
      background: linear-gradient(135deg, #07c160, #059669);
      color: #fff;
      font-size: 15.5px;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 0 6px 16px rgba(7, 193, 96, 0.25);
    }
    .fallback {
      display: none;
      margin-top: 16px;
      padding-top: 16px;
      border-top: 1px dashed #cbd5e1;
    }
    .code-box {
      font-size: 17px;
      font-weight: 700;
      padding: 10px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      margin: 10px 0;
      user-select: all;
    }
    .btn-copy {
      width: 100%;
      padding: 11px;
      border-radius: 10px;
      border: 1px solid #2563eb;
      background: #eff6ff;
      color: #1d4ed8;
      font-weight: 600;
      cursor: pointer;
    }
    .qr-img { width: 150px; height: 150px; margin: 10px auto; display: block; border-radius: 8px; }
    .dy-mask {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.85);
      color: #fff;
      z-index: 999;
      padding: 24px;
      text-align: right;
    }
    .dy-card {
      margin-top: 14px;
      background: #1e293b;
      padding: 18px;
      border-radius: 14px;
      text-align: left;
      font-size: 14px;
      line-height: 1.7;
    }
    .toast {
      position: fixed; top: 20px; left: 50%; transform: translateX(-50%);
      background: rgba(15,23,42,0.9); color: #fff; padding: 9px 18px;
      border-radius: 999px; font-size: 13px; display: none; z-index: 1000;
    }
  </style>
</head>
<body>
  <div class="toast" id="toast"></div>

  <div class="dy-mask" id="dyMask" onclick="this.style.display='none'">
    <div style="font-size:20px;font-weight:700;">↗️ 点击右上角「···」</div>
    <div class="dy-card" onclick="event.stopPropagation()">
      <p>当前应用内置环境限制自动拉起外部名片，请点击右上角 <strong>「···」 -> 「在浏览器中打开」</strong> 即可 1 秒自动进入！</p>
      <button class="btn-copy" style="margin-top:12px;" onclick="copyServiceId()">或点此复制专属顾问号：${csId}</button>
    </div>
  </div>

  <div class="box">
    <img class="cover" src="${img}" alt="${t}" />
    <div class="title">${t}</div>
    <div class="sub">${d}</div>

    <div class="status-line" id="statusLine">⚡ 正在为您安全连接【${nick}】...</div>

    <!-- 若浏览器屏蔽非手势自动跳转，用户可点此按钮手势触发 -->
    <button class="btn-go" id="manualBtn" onclick="triggerJump(true)">
      立即前往联系【${nick}】
    </button>

    <div class="fallback" id="fallbackBox">
      <div style="font-size:12px;color:#64748b;">如未能自动跳转，请手动复制专属服务号或扫码联系：</div>
      ${qr ? `<img class="qr-img" src="${qr}" alt="名片" />` : ''}
      <div class="code-box">${csId}</div>
      <button class="btn-copy" onclick="copyServiceId()">📋 一键复制服务号（${csId}）</button>
    </div>
  </div>

  <script>
    const LINK_ID = ${params.linkId};
    const JUMP_TYPE = ${JSON.stringify(params.jumpType)};
    const TARGET_URL = ${JSON.stringify(params.targetUrl)};
    const SERVICE_ID = ${JSON.stringify(params.assignedWechatId)};

    function detectEnv() {
      const ua = navigator.userAgent.toLowerCase();
      if (ua.includes('aweme') || ua.includes('bytedance') || ua.includes('toutiao')) return 'douyin';
      if (ua.includes('micromessenger')) return 'wechat';
      if (/iphone|ipad|ipod/.test(ua)) return 'ios';
      if (ua.includes('android')) return 'android';
      return 'pc';
    }
    const CLIENT_ENV = detectEnv();

    function sendTrack(eventType) {
      const payload = JSON.stringify({
        shortLinkId: LINK_ID,
        eventType,
        assignedWechat: SERVICE_ID,
        clientEnv: CLIENT_ENV,
      });
      if (navigator.sendBeacon) {
        navigator.sendBeacon('/api/v3/links/track', new Blob([payload], { type: 'application/json' }));
      } else {
        fetch('/api/v3/links/track', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true
        }).catch(() => {});
      }
    }

    function showToast(msg) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.style.display = 'block';
      setTimeout(() => { el.style.display = 'none'; }, 2400);
    }

    async function copyToClipboard(text) {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch {}
      const input = document.createElement('input');
      input.value = text;
      input.style.position = 'fixed';
      input.style.opacity = '0';
      document.body.appendChild(input);
      input.select();
      input.setSelectionRange(0, 99999);
      const ok = document.execCommand('copy');
      document.body.removeChild(input);
      return ok;
    }

    async function copyServiceId() {
      await copyToClipboard(SERVICE_ID);
      sendTrack('copy_wechat');
      showToast('✅ 已复制：' + SERVICE_ID);
    }

    function triggerJump(isManualClick) {
      if (isManualClick) sendTrack('jump_click');

      if ((JUMP_TYPE === 'wecom_url' || JUMP_TYPE === 'wxa_link') && TARGET_URL) {
        if (CLIENT_ENV === 'douyin' && !TARGET_URL.startsWith('https://')) {
          document.getElementById('dyMask').style.display = 'block';
          document.getElementById('fallbackBox').style.display = 'block';
          return;
        }

        let switched = false;
        const markSwitched = () => { if (document.hidden) switched = true; };
        document.addEventListener('visibilitychange', markSwitched, { once: true });
        window.addEventListener('pagehide', () => { switched = true; }, { once: true });

        window.location.href = TARGET_URL;

        setTimeout(() => {
          if (!switched && !document.hidden) {
            document.getElementById('statusLine').textContent = '请点击下方按钮确认进入服务名片';
            if (CLIENT_ENV === 'douyin') document.getElementById('dyMask').style.display = 'block';
            document.getElementById('fallbackBox').style.display = 'block';
          }
        }, 1800);
        return;
      }

      // 兜底模式：非手势不强跳，手势点击后复制并尝试拉起
      if (!isManualClick) {
        document.getElementById('statusLine').textContent = '服务通道已就绪，请点击下方按钮连接顾问';
        document.getElementById('fallbackBox').style.display = 'block';
        return;
      }

      if (CLIENT_ENV === 'douyin') {
        document.getElementById('dyMask').style.display = 'block';
        document.getElementById('fallbackBox').style.display = 'block';
        return;
      }

      copyServiceId();
      document.getElementById('fallbackBox').style.display = 'block';
      const proto = ['wei', 'xin', '://'].join('');
      setTimeout(() => { window.location.href = proto; }, 300);
    }

    window.addEventListener('DOMContentLoaded', () => {
      sendTrack('pv');
      // 如果是企微获客链接或小程序 URL Link，且不在抖音限制内，打开 200ms 后自动触发直跳！
      if ((JUMP_TYPE === 'wecom_url' || JUMP_TYPE === 'wxa_link') && TARGET_URL && CLIENT_ENV !== 'douyin') {
        setTimeout(() => triggerJump(false), 200);
      } else if (CLIENT_ENV === 'douyin') {
        document.getElementById('statusLine').textContent = '请点击下方按钮或右上角在浏览器中打开';
      } else {
        document.getElementById('statusLine').textContent = '顾问通道已分配，点击下方按钮立即连接';
      }
    });
  </script>
</body>
</html>`;
  }
}