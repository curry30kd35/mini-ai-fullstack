import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../../prisma/prisma.service';

export interface JwtPayload {
  sub: number;
  email: string;
  role: string;
  tv?: number; //1. 新增：Token 中携带的设备版本号
  iat?: number;
  exp?: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderWithScheme('JWT'),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('JWT_SECRET')!,
    });
  }

  async validate(payload: JwtPayload) {
    // 保留原有的时间截断检查
    const minValidIat = Number(this.configService.get('JWT_MIN_IAT') || 0);
    if (minValidIat > 0 && (!payload.iat || payload.iat < minValidIat)) {
      throw new UnauthorizedException('安全策略已升级，请重新登录');
    }

    const user = await this.prisma.user.findFirst({
      where: {
        id: payload.sub,
        isDeleted: false,
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        tokenVersion: true, //  2. 查出数据库里最新的版本号
      },
    });

    if (!user) {
      throw new UnauthorizedException('令牌有效，但对应用户不存在或已被停用！');
    }

    // 3. 【核心互踢判断】如果 Token 里的版本号和数据库里的最新版本号对不上，说明已在别处登录！
    // (可选备注：如果你希望 demo@qq.com 多位面试官共用不互踢，只需在这行加：user.email !== 'demo@qq.com' && ...)
    if (payload.tv === undefined || user.tokenVersion !== payload.tv) {
      throw new UnauthorizedException('您的账号已在其他设备登录，当前会话已下线！');
    }

    // 剥离内部字段 tokenVersion，保持 req.user 干净
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    };
  }
}