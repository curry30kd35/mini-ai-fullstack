import {
  Injectable,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import * as bcrypt from 'bcryptjs';
import { JwtService } from '@nestjs/jwt'; // 假设你后面要用 JWT 做登录状态

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  /**
   * 用户注册：加盐哈希加密入库
   */
  async register(dto: RegisterDto) {
    // 1. 检查邮箱是否重复
    const exist = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (exist) {
      throw new ConflictException('该邮箱已被注册，请直接登录！');
    }

    // 2. 核心：使用 bcrypt 进行加盐哈希（Cost factor 推荐设为 10）
    // 盐（Salt）会自动随机生成并混入哈希值中，即使两个用户密码完全一样，存入数据库的哈希串也绝对不同！
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(dto.password, saltRounds);

    // 3. 密文存入数据库
    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        name: dto.name,
        role: 'USER',
        password: hashedPassword, // 秘钥
      },
      // 4. 关键安全规范：返回结果绝对不能包含 password 字段
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        createdAt: true,
      },
    });

    return user;
  }

  //   用户登录验证密码是否正确
  /**
   * 2. 【今日核心】用户登录验证与签发 Token
   */
  /**
   * 登录：每次登录成功，数据库中 tokenVersion 原子 +1，从而踢掉此前所有旧设备！
   */
  async login(dto: LoginDto) {
    const user = await this.prisma.user.findFirst({
      where: {
        email: dto.email,
        isDeleted: false,
      },
    });

    if (!user) {
      throw new UnauthorizedException('邮箱或密码错误！');
    }

    const isPasswordValid = await bcrypt.compare(dto.password, user.password);
    if (!isPasswordValid) {
      throw new UnauthorizedException('邮箱或密码错误！');
    }

    // 【核心改造】登录验证通过后，原子性将数据库中该用户的 tokenVersion 加 1
    const updatedUser = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        tokenVersion: { increment: 1 },
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        tokenVersion: true,
      },
    });

    // 把最新的版本号 tv 刻进新签发的 JWT Payload 中
    const payload = {
      sub: updatedUser.id,
      email: updatedUser.email,
      role: updatedUser.role,
      tv: updatedUser.tokenVersion,
    };

    const accessToken = await this.jwtService.signAsync(payload);

    return {
      accessToken,
      user: {
        id: updatedUser.id,
        name: updatedUser.name,
        email: updatedUser.email,
        role: updatedUser.role,
      },
    };
  }

  // 获取所有用户
  async getUserList() {
    return this.prisma.user.findMany({
      where: {
        isDeleted: false,
      },
      orderBy: [{ createdAt: 'desc' }],
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
      },
    });
  }
}
