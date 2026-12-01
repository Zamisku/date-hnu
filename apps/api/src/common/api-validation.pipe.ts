import { ArgumentMetadata, ValidationPipe } from '@nestjs/common';

/**
 * Global validation with one exception: query and route params declared as
 * `number` stay strings. The default pipe would coerce "abc" to NaN, and
 * DefaultValuePipe then treats NaN as a missing value and substitutes the
 * default — so ParseIntPipe never sees the bad input.
 */
export class ApiValidationPipe extends ValidationPipe {
  protected override transformPrimitive(
    value: any,
    metadata: ArgumentMetadata,
  ): any {
    if (
      metadata.metatype === Number &&
      (metadata.type === 'query' || metadata.type === 'param')
    ) {
      return value;
    }
    return super.transformPrimitive(value, metadata);
  }
}
