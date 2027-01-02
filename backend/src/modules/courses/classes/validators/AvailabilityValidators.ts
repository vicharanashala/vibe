import {Type} from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsString,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {JSONSchema} from 'class-validator-jsonschema';
import {AVAILABILITIES, Availability} from '#courses/utils/modeAvailability.js';

class AvailabilityBody {
  @JSONSchema({
    title: 'Available in',
    description:
      "Sets both mode settings at once: 'inherit' clears both (follow the level above), 'both' is study on and strict on, 'study' is study on and strict off, 'strict' is study off and strict on. There is no value for neither mode.",
    type: 'string',
    enum: [...AVAILABILITIES],
    example: 'study',
  })
  @IsIn(AVAILABILITIES)
  mode: Availability;
}

class ItemAvailabilityResponse {
  @JSONSchema({description: 'ID of the item', type: 'string', readOnly: true})
  @IsString()
  itemId: string;

  @JSONSchema({
    description:
      "The item's own study-mode setting after the update (null = inherit)",
    type: 'boolean',
    nullable: true,
    readOnly: true,
  })
  @ValidateIf(o => o.studyModeEnabled !== null)
  @IsBoolean()
  studyModeEnabled: boolean | null;

  @JSONSchema({
    description:
      "The item's own strict-mode setting after the update (null = inherit)",
    type: 'boolean',
    nullable: true,
    readOnly: true,
  })
  @ValidateIf(o => o.strictModeEnabled !== null)
  @IsBoolean()
  strictModeEnabled: boolean | null;
}

class NoModeNodeResponse {
  @JSONSchema({description: 'Which level the node is', readOnly: true})
  @IsIn(['module', 'section', 'item'])
  level: 'module' | 'section' | 'item';

  @JSONSchema({
    description: 'ID of the module, section or item',
    readOnly: true,
  })
  @IsString()
  id: string;

  @JSONSchema({description: 'Its name', readOnly: true})
  @IsString()
  name: string;
}

class NoModeAvailableDetails {
  @JSONSchema({
    description:
      'The first 20 modules, sections and items that would be left in neither mode',
    readOnly: true,
  })
  @IsArray()
  @ValidateNested({each: true})
  @Type(() => NoModeNodeResponse)
  nodes: NoModeNodeResponse[];
}

class NoModeAvailableErrorResponse {
  @JSONSchema({description: 'The error message', readOnly: true})
  @IsString()
  message: string;

  @JSONSchema({description: 'Always NO_MODE_AVAILABLE', readOnly: true})
  @IsIn(['NO_MODE_AVAILABLE'])
  name: 'NO_MODE_AVAILABLE';

  @JSONSchema({description: 'The nodes left without a mode', readOnly: true})
  @ValidateNested()
  @Type(() => NoModeAvailableDetails)
  details: NoModeAvailableDetails;
}

export {
  AvailabilityBody,
  ItemAvailabilityResponse,
  NoModeNodeResponse,
  NoModeAvailableDetails,
  NoModeAvailableErrorResponse,
};

export const AVAILABILITY_VALIDATORS = [
  AvailabilityBody,
  ItemAvailabilityResponse,
  NoModeNodeResponse,
  NoModeAvailableDetails,
  NoModeAvailableErrorResponse,
];
