import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsMongoId,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { EVENT_TYPES, SEVERITIES } from '../../types.js';
import type { EngagementEventType, Severity } from '../../types.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export class EngagementEventBody {
  @IsUUID() id: string;
  @IsIn(EVENT_TYPES) type: EngagementEventType;
  @IsIn(SEVERITIES) severity: Severity;
  @IsISO8601() at: string;
  @IsOptional() @IsInt() @Min(0) @Max(DAY_MS) durationMs?: number;
}

export class RecordEventsBody {
  @IsUUID() sessionId: string;
  @IsMongoId() courseId: string;
  @IsMongoId() versionId: string;
  @IsMongoId() itemId: string;
  @IsInt() @Min(0) @Max(DAY_MS) durationMs: number;

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => EngagementEventBody)
  events: EngagementEventBody[];
}
