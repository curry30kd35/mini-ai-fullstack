import { IsInt, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class TrackEventDto {
  @IsInt()
  shortLinkId: number;

  @IsString()
  @IsIn(['pv', 'copy_wechat', 'jump_click'])
  eventType: 'pv' | 'copy_wechat' | 'jump_click';

  @IsOptional()
  @IsString()
  @MaxLength(64)
  assignedWechat?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  clientEnv?: string;
}