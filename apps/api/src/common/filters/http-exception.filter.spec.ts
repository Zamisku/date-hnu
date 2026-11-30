import {
  ArgumentsHost,
  BadRequestException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { HttpExceptionFilter } from './http-exception.filter';

function createHost() {
  const jsonMock = jest.fn<unknown, [unknown]>();
  const statusMock = jest.fn<{ json: typeof jsonMock }, [number]>(() => ({
    json: jsonMock,
  }));
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status: statusMock }),
    }),
  } as unknown as ArgumentsHost;

  return { host, statusMock, jsonMock };
}

describe('HttpExceptionFilter', () => {
  let filter: HttpExceptionFilter;
  let consoleErrorSpy: jest.SpyInstance;

  beforeEach(() => {
    filter = new HttpExceptionFilter();
    consoleErrorSpy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  it('formats HttpException with string response body', () => {
    const { host, statusMock, jsonMock } = createHost();
    filter.catch(
      new HttpException('自定义错误', HttpStatus.I_AM_A_TEAPOT),
      host,
    );

    expect(statusMock).toHaveBeenCalledWith(HttpStatus.I_AM_A_TEAPOT);
    expect(jsonMock).toHaveBeenCalledWith({
      statusCode: HttpStatus.I_AM_A_TEAPOT,
      message: '自定义错误',
    });
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it('formats HttpException with single string message in object response', () => {
    const { host, statusMock, jsonMock } = createHost();
    filter.catch(new BadRequestException('参数错误'), host);

    expect(statusMock).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(jsonMock).toHaveBeenCalledWith({
      statusCode: HttpStatus.BAD_REQUEST,
      message: '参数错误',
    });
  });

  it('joins array messages (e.g. ValidationPipe errors) with "; "', () => {
    const { host, statusMock, jsonMock } = createHost();
    filter.catch(
      new BadRequestException(['username 格式错误', 'password 过短']),
      host,
    );

    expect(statusMock).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(jsonMock).toHaveBeenCalledWith({
      statusCode: HttpStatus.BAD_REQUEST,
      message: 'username 格式错误; password 过短',
    });
  });

  it('falls back to exception.message when object response has no message field', () => {
    const { host, statusMock, jsonMock } = createHost();
    filter.catch(
      new HttpException({ error: 'Forbidden' }, HttpStatus.FORBIDDEN),
      host,
    );

    expect(statusMock).toHaveBeenCalledWith(HttpStatus.FORBIDDEN);
    expect(jsonMock).toHaveBeenCalledWith({
      statusCode: HttpStatus.FORBIDDEN,
      message: 'Http Exception',
    });
  });

  it('preserves empty string message in object response without falling back to exception.message', () => {
    const { host, statusMock, jsonMock } = createHost();
    filter.catch(new HttpException({ message: '' }, 400), host);

    expect(statusMock).toHaveBeenCalledWith(400);
    expect(jsonMock).toHaveBeenCalledWith({
      statusCode: 400,
      message: '',
    });
  });

  it('logs Error instances and returns 500 generic message', () => {
    const { host, statusMock, jsonMock } = createHost();
    const err = new Error('db connection lost');
    filter.catch(err, host);

    expect(consoleErrorSpy).toHaveBeenCalledWith(err);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(jsonMock).toHaveBeenCalledWith({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: '服务器内部错误',
    });
  });

  it('logs non-Error thrown values and returns 500 generic message', () => {
    const { host, statusMock, jsonMock } = createHost();
    filter.catch('unexpected string error', host);

    expect(consoleErrorSpy).toHaveBeenCalledWith('unexpected string error');
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(jsonMock).toHaveBeenCalledWith({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: '服务器内部错误',
    });
  });
});
