import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsBoolean,
  IsArray,
  ValidateNested,
  MaxLength,
  Matches,
  IsIn,
} from 'class-validator';
import { Type } from 'class-transformer';

export class WechatPoolItemDto {
  @IsNotEmpty({ message: '微信号不能为空' })
  @IsString()
  @MaxLength(64)
  wechatId: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  nickname?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  qrUrl?: string;
}

export class CreateShortLinkDto {
  @IsOptional()
  @IsString()
  @Matches(/^[a-zA-Z0-9_-]{3,32}$/, {
    message: '短码只能包含3~32位字母、数字、下划线或横杠',
  })
  code?: string;

  @IsNotEmpty({ message: '卡片主标题不能为空' })
  @IsString()
  @MaxLength(64, { message: '卡片标题最多64个字' })
  title: string;

  @IsNotEmpty({ message: '卡片副标题不能为空' })
  @IsString()
  @MaxLength(160, { message: '副标题最多160个字' })
  description: string;

  @IsNotEmpty({ message: '封面图片链接不能为空' })
  @IsString()
  @MaxLength(500)
  coverImage: string;

  @IsOptional()
  @IsString()
  @IsIn(['douyin_group', 'douyin_dm', 'xiaohongshu', 'other'])
  channel?: string;

  @IsOptional()
  @IsString()
  @IsIn(['wechat_pool', 'wecom_url', 'wxa_link'])
  jumpType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  wecomUrl?: string;

  @IsOptional()
  @IsArray({ message: '客服号池必须是数组' })
  @ValidateNested({ each: true })
  @Type(() => WechatPoolItemDto)
  wechatPool?: WechatPoolItemDto[];

  @IsOptional()
  @IsString()
  @MaxLength(255)
  backupDomain?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}