import {IsBoolean, ValidateIf} from 'class-validator';
import {JSONSchema} from 'class-validator-jsonschema';

class StrictModeBody {
  @JSONSchema({
    title: 'Strict mode setting',
    description:
      'true includes this in strict mode and its progress, false removes it from strict mode (excluded from strict progress), null clears the setting so it inherits from the level above (item → section → module; included when nothing is set).',
    type: 'boolean',
    nullable: true,
  })
  @ValidateIf(o => o.strictModeEnabled !== null)
  @IsBoolean()
  strictModeEnabled: boolean | null;
}

class ItemStrictModeResponse {
  @JSONSchema({description: 'ID of the item', type: 'string', readOnly: true})
  itemId: string;

  @JSONSchema({
    description:
      "The item's own strict-mode setting after the update (null = inherit)",
    type: 'boolean',
    nullable: true,
    readOnly: true,
  })
  strictModeEnabled: boolean | null;
}

export {StrictModeBody, ItemStrictModeResponse};

export const STRICT_MODE_VALIDATORS = [StrictModeBody, ItemStrictModeResponse];
