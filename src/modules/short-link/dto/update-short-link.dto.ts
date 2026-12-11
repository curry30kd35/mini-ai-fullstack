import {
  IsString,
  IsOptional,
  IsBoolean,
  IsArray,
  ValidateNested,
  MaxLength,
  IsIn,
} from 'class-validator';
import { Type } from 'class-transformer';
import { WechatPoolItemDto } from './create-short-link.dto';

export class UpdateShortLinkDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  coverImage?: string;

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
  @IsArray()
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