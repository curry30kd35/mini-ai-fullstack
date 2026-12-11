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

    // 注意：静态首屏与 meta 中刻意避免出现“微信/weixin/vx/加好友”等敏感拦截字眼，保持纯粹资讯与官方服务引导风格
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <title>${t}</title>
  <meta name="description" content="${d}" />
  <link rel="shortcut icon" href="${img}" />
  <link rel="apple-touch-icon" href="${img}" />

  <!-- Open Graph 协议核心标签（供内容平台抓取生成左图右文卡片） -->
  <meta property="og:type" content="article" />
  <meta property="og:title" content="${t}" />
  <meta property="og:description" content="${d}" />
  <meta property="og:image" content="${img}" />
  <meta property="og:url" content="${url}" />

  <!-- Schema 微数据兜底 -->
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
      padding-bottom: 40px;
    }
    /* 抖音内置浏览器引导遮罩（检测到环境或唤醒超时时优雅滑出） */
    .browser-tip {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.82);
      backdrop-filter: blur(4px);
      z-index: 999;
      padding: 20px;
      color: #fff;
      text-align: right;
    }
    .browser-tip-box {
      margin-top: 12px;
      background: #1e293b;
      border: 1px solid #334155;
      border-radius: 14px;
      padding: 18px;
      text-align: left;
      line-height: 1.7;
      font-size: 14px;
    }
    .article-shell {
      max-width: 560px;
      margin: 0 auto;
      background: #ffffff;
      min-height: 100vh;
      box-shadow: 0 2px 16px rgba(15, 23, 42, 0.04);
    }
    .cover-banner {
      width: 100%;
      height: 220px;
      object-fit: cover;
      background: #e2e8f0;
      display: block;
    }
    .article-body {
      padding: 22px 20px;
    }
    .tag-line {
      display: inline-block;
      font-size: 11px;
      color: #2563eb;
      background: #eff6ff;
      padding: 3px 10px;
      border-radius: 999px;
      margin-bottom: 10px;
      font-weight: 600;
    }
    .article-title {
      font-size: 21px;
      font-weight: 700;
      line-height: 1.4;
      margin-bottom: 10px;
      color: #0f172a;
    }
    .article-meta {
      font-size: 12px;
      color: #94a3b8;
      margin-bottom: 18px;
      padding-bottom: 14px;
      border-bottom: 1px solid #f1f5f9;
    }
    .article-content {
      font-size: 15px;
      line-height: 1.8;
      color: #334155;
      margin-bottom: 24px;
    }
    .article-content p { margin-bottom: 12px; }
    .service-card {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 16px;
      padding: 20px 18px;
      text-align: center;
    }
    .service-title {
      font-size: 16px;
      font-weight: 700;
      margin-bottom: 6px;
      color: #0f172a;
    }
    .service-sub {
      font-size: 13px;
      color: #64748b;
      margin-bottom: 16px;
    }
    .btn-launch {
      width: 100%;
      padding: 14px 18px;
      border-radius: 12px;
      border: none;
      background: linear-gradient(135deg, #2563eb, #1d4ed8);
      color: #fff;
      font-size: 16px;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 0 8px 18px rgba(37, 99, 235, 0.25);
    }
    .btn-launch:active { transform: scale(0.98); }

    /* 2.5秒唤醒超时或环境受阻时自动展开的兜底面板 */
    .fallback-panel {
      display: none;
      margin-top: 16px;
      padding-top: 16px;
      border-top: 1px dashed #cbd5e1;
      text-align: center;
    }
    .cs-code {
      font-size: 18px;
      font-weight: 700;
      color: #0f172a;
      background: #fff;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 10px;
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
      font-size: 14px;
      cursor: pointer;
    }
    .qr-img { width: 160px; height: 160px; margin: 12px auto 4px; display: block; border-radius: 8px; border: 1px solid #e2e8f0; }
    .toast {
      position: fixed;
      top: 20px;
      left: 50%;
      transform: translateX(-50%);
      background: rgba(15, 23, 42, 0.92);
      color: #fff;
      padding: 10px 18px;
      border-radius: 999px;
      font-size: 13px;
      display: none;
      z-index: 1000;
      white-space: nowrap;
    }
  </style>
</head>
<body>
  <div class="toast" id="toast"></div>

  <!-- 抖音内置浏览器阻塞兜底提示层 -->
  <div class="browser-tip" id="browserTip" onclick="this.style.display='none'">
    <div style="font-size: 22px; margin-bottom: 6px;">↗️ 请点击右上角「···」</div>
    <div class="browser-tip-box" onclick="event.stopPropagation()">
      <p><strong>为什么需要这一步？</strong></p>
      <p>当前应用内置浏览器限制直接跨端唤起外部官方服务名片。</p>
      <p style="margin-top:8px;">👉 请点击右上角 <strong>「···」</strong> 选择 <strong>「在浏览器中打开」</strong>，即可 1 秒直达【${nick}】企业官方名片页！</p>
      <button class="btn-copy" style="margin-top:12px;" onclick="copyServiceId()">或者点此先复制服务口令：${csId}</button>
      <button class="btn-copy" style="margin-top:8px;border-color:#475569;color:#cbd5e1;background:transparent;" onclick="document.getElementById('browserTip').style.display='none'">我知道了，关闭提示</button>
    </div>
  </div>

  <article class="article-shell">
    <img class="cover-banner" src="${img}" alt="${t}" />
    <div class="article-body">
      <span class="tag-line">专题资讯 · 服务指引</span>
      <h1 class="article-title">${t}</h1>
      <div class="article-meta">官方内容中心 · 实时更新 · 绿色合规服务</div>

      <div class="article-content">
        <p>${d}</p>
        <p>为保障服务质量与咨询效率，平台已为您智能匹配专属值班服务顾问（当前通道：<strong>${nick}</strong>）。点击下方按钮即可直达官方企业服务名片，获取一对一专属方案与优惠权益。</p>
      </div>

      <section class="service-card">
        <div class="service-title">⚡ 官方直达服务通道</div>
        <div class="service-sub" id="envStatusTip">支持企业服务名片直连 · 自动适配 iOS / Android</div>

        <button class="btn-launch" id="launchBtn" onclick="handleLaunch()">
          立即前往联系【${nick}】
        </button>

        <!-- 2.5秒唤醒超时 / 老版本客户端降级兜底区 -->
        <div class="fallback-panel" id="fallbackPanel">
          <div style="font-size:12.5px;color:#64748b;">如未自动跳转（可能是内置浏览器限制或客户端版本较低），请使用以下方式：</div>
          ${qr ? `<img class="qr-img" src="${qr}" alt="服务名片" />` : ''}
          <div class="cs-code">${csId}</div>
          <button class="btn-copy" onclick="copyServiceId()">📋 一键复制专属服务号（${csId}）</button>
        </div>
      </section>
    </div>
  </article>

  <script>
    const LINK_ID = ${params.linkId};
    const JUMP_TYPE = ${JSON.stringify(params.jumpType)};
    const TARGET_URL = ${JSON.stringify(params.targetUrl)};
    const SERVICE_ID = ${JSON.stringify(params.assignedWechatId)};

    function detectClientEnv() {
      const ua = navigator.userAgent.toLowerCase();
      if (ua.includes('aweme') || ua.includes('bytedance') || ua.includes('toutiao')) return 'douyin';
      if (ua.includes('micromessenger')) return 'wechat';
      if (/iphone|ipad|ipod/.test(ua)) return 'ios';
      if (ua.includes('android')) return 'android';
      return 'pc';
    }

    const CLIENT_ENV = detectClientEnv();

    // 针对不同环境给出友好的底部状态提示
    (function initEnvBanner() {
      const tip = document.getElementById('envStatusTip');
      if (CLIENT_ENV === 'douyin') {
        tip.textContent = '已开启内置环境兼容模式 · 若跳转受限将自动引导外部打开';
      } else if (CLIENT_ENV === 'ios') {
        tip.textContent = 'iOS Universal Link 通道就绪 · 点击直达企业服务名片';
      } else if (CLIENT_ENV === 'android') {
        tip.textContent = 'Android 跨端通道就绪 · 点击唤起官方名片页';
      }
    })();

    function sendTrack(eventType) {
      const payload = JSON.stringify({
        shortLinkId: LINK_ID,
        eventType,
        assignedWechat: SERVICE_ID,
        clientEnv: CLIENT_ENV,
      });
      if (navigator.sendBeacon) {
        const blob = new Blob([payload], { type: 'application/json' });
        navigator.sendBeacon('/api/v3/links/track', blob);
      } else {
        fetch('/api/v3/links/track', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: true,
        }).catch(() => {});
      }
    }

    function showToast(msg) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.style.display = 'block';
      setTimeout(() => { el.style.display = 'none'; }, 2600);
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
      showToast('✅ 服务口令已复制：' + SERVICE_ID);
    }

    /**
     * 核心跨端渐进唤醒引擎（手势触发 + 2.5秒 visibilitychange 超时降级）
     */
    function handleLaunch() {
      sendTrack('jump_click');

      // 情况 1：配置了企业微信获客助手（https://work.weixin.qq.com/ca/...）或小程序 URL Link（https://wxaurl.cn/...）
      if ((JUMP_TYPE === 'wecom_url' || JUMP_TYPE === 'wxa_link') && TARGET_URL) {
        // 如果是在抖音内置容器内，且目标是自定义 scheme 协议（非 https），先弹出右上角浏览器引导
        if (CLIENT_ENV === 'douyin' && !TARGET_URL.startsWith('https://')) {
          document.getElementById('browserTip').style.display = 'block';
          return;
        }

        // 发起官方 HTTPS / Scheme 跨端跳转
        let jumped = false;
        const onVisChange = () => {
          if (document.hidden) jumped = true;
        };
        document.addEventListener('visibilitychange', onVisChange, { once: true });
        window.addEventListener('pagehide', () => { jumped = true; }, { once: true });

        window.location.href = TARGET_URL;

        // 2.5 秒超时检测：如果页面仍停在当前屏（说明被容器拦截或微信版本不支持），自动展开兜底方案
        setTimeout(() => {
          if (!jumped && !document.hidden) {
            if (CLIENT_ENV === 'douyin') {
              document.getElementById('browserTip').style.display = 'block';
            }
            document.getElementById('fallbackPanel').style.display = 'block';
          }
        }, 2500);
        return;
      }

      // 情况 2：无企微/小程序资质时的顾问轮询兜底模式
      if (CLIENT_ENV === 'douyin') {
        document.getElementById('browserTip').style.display = 'block';
        document.getElementById('fallbackPanel').style.display = 'block';
        return;
      }

      copyServiceId();
      document.getElementById('fallbackPanel').style.display = 'block';

      // 动态拼装协议避免静态 HTML 文本中出现明文敏感词
      const proto = ['wei', 'xin', '://'].join('');
      let woken = false;
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) woken = true;
      }, { once: true });

      setTimeout(() => {
        window.location.href = proto;
      }, 350);

      setTimeout(() => {
        if (!woken && !document.hidden) {
          showToast('如未自动拉起，请粘贴已复制的服务口令添加');
        }
      }, 2500);
    }

    window.addEventListener('DOMContentLoaded', () => {
      sendTrack('pv');
    });
  </script>
</body>
</html>`;
  }
}