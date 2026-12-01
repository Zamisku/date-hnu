import {
  BadRequestException,
  DefaultValuePipe,
  ParseIntPipe,
} from '@nestjs/common';
import { ApiValidationPipe } from './api-validation.pipe';

describe('ApiValidationPipe numeric query params', () => {
  const validation = new ApiValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const defaults = new DefaultValuePipe(100);
  const parseInt = new ParseIntPipe();

  async function take(raw: unknown): Promise<number> {
    const preserved = (await validation.transform(raw, {
      type: 'query',
      metatype: Number,
      data: 'take',
    })) as unknown;
    const withDefault = defaults.transform(preserved, {
      type: 'query',
      data: 'take',
    }) as unknown;
    if (typeof withDefault !== 'string' && typeof withDefault !== 'number') {
      throw new Error('take was not a string or number');
    }
    return parseInt.transform(String(withDefault), {
      type: 'query',
      data: 'take',
    });
  }

  it('rejects a non-numeric take instead of falling back to the default', async () => {
    await expect(take('abc')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects fractional values', async () => {
    await expect(take('12.5')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('parses integer strings including zero', async () => {
    await expect(take('0')).resolves.toBe(0);
    await expect(take('25')).resolves.toBe(25);
  });

  it('applies DefaultValuePipe when take is omitted', async () => {
    await expect(take(undefined)).resolves.toBe(100);
  });
});
