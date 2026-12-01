import { Test } from '@nestjs/testing';
import nodemailer from 'nodemailer';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailService } from './email.service';

jest.mock('nodemailer', () => ({
  __esModule: true,
  default: {
    createTransport: jest.fn(),
  },
}));

describe('EmailService', () => {
  let service: EmailService;
  let emailLogCreateMock: jest.Mock<Promise<unknown>, [unknown]>;
  let sendMailTransportMock: jest.Mock<Promise<unknown>, [unknown]>;
  const createTransportMock = nodemailer.createTransport as jest.Mock;

  const originalEnv = { ...process.env };

  beforeEach(async () => {
    process.env = { ...originalEnv };
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;
    delete process.env.SMTP_SECURE;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.SMTP_FROM;

    emailLogCreateMock = jest
      .fn<Promise<unknown>, [unknown]>()
      .mockResolvedValue({
        id: 'log-1',
      });
    sendMailTransportMock = jest.fn<Promise<unknown>, [unknown]>();
    createTransportMock.mockReset();
    createTransportMock.mockReturnValue({
      sendMail: sendMailTransportMock,
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        EmailService,
        {
          provide: PrismaService,
          useValue: {
            emailLog: {
              create: emailLogCreateMock,
            },
          },
        },
      ],
    }).compile();

    service = moduleRef.get(EmailService);
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('getStatus', () => {
    it('returns configured: false when SMTP_HOST is unset or whitespace', () => {
      expect(service.getStatus()).toEqual({ configured: false });

      process.env.SMTP_HOST = '   ';
      expect(service.getStatus()).toEqual({ configured: false });
    });

    it('returns configured: true with host and resolved from when SMTP_HOST is set', () => {
      process.env.SMTP_HOST = 'smtp.example.com';
      process.env.SMTP_USER = 'bot@example.com';
      expect(service.getStatus()).toEqual({
        configured: true,
        host: 'smtp.example.com',
        from: 'bot@example.com',
      });

      process.env.SMTP_FROM = 'PM Platform <noreply@example.com>';
      expect(service.getStatus()).toEqual({
        configured: true,
        host: 'smtp.example.com',
        from: 'PM Platform <noreply@example.com>',
      });
    });
  });

  describe('sendMail', () => {
    it('degrades safely with skipped result and EmailLog when SMTP_HOST is not configured', async () => {
      const res = await service.sendMail({
        to: 'user@example.com',
        subject: '测试主题',
        text: '测试内容',
        type: 'task.assigned',
        userId: 'u-1',
      });

      expect(res).toEqual({
        sent: false,
        skipped: true,
        reason: 'SMTP not configured',
      });
      expect(createTransportMock).not.toHaveBeenCalled();
      expect(emailLogCreateMock).toHaveBeenCalledWith({
        data: {
          userId: 'u-1',
          to: 'user@example.com',
          subject: '测试主题',
          type: 'task.assigned',
          status: 'skipped',
          reason: 'SMTP not configured',
        },
      });
    });

    it('skips when recipient email is empty even if SMTP is configured', async () => {
      process.env.SMTP_HOST = 'smtp.example.com';

      const res = await service.sendMail({
        to: '   ',
        subject: 'Empty to',
        text: 'Body',
      });

      expect(res).toEqual({
        sent: false,
        skipped: true,
        reason: 'Recipient email is empty',
      });
      expect(createTransportMock).not.toHaveBeenCalled();
      expect(emailLogCreateMock).toHaveBeenCalledWith({
        data: {
          userId: null,
          to: '',
          subject: 'Empty to',
          type: '',
          status: 'skipped',
          reason: 'Recipient email is empty',
        },
      });
    });

    it('sends email via nodemailer and logs sent status on success', async () => {
      process.env.SMTP_HOST = 'smtp.example.com';
      process.env.SMTP_PORT = '465';
      process.env.SMTP_USER = 'mailer@example.com';
      process.env.SMTP_PASS = 'secret';
      process.env.SMTP_FROM = 'PM <mailer@example.com>';
      sendMailTransportMock.mockResolvedValue({ messageId: 'msg-1' });

      const res = await service.sendMail({
        to: ' alice@example.com ',
        subject: '通知',
        text: '正文',
        html: '<p>正文</p>',
        type: 'report.received',
        userId: 'u-2',
      });

      expect(res).toEqual({ sent: true });
      expect(createTransportMock).toHaveBeenCalledWith({
        host: 'smtp.example.com',
        port: 465,
        secure: true,
        auth: { user: 'mailer@example.com', pass: 'secret' },
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 10000,
      });
      expect(sendMailTransportMock).toHaveBeenCalledWith({
        from: 'PM <mailer@example.com>',
        to: 'alice@example.com',
        subject: '通知',
        text: '正文',
        html: '<p>正文</p>',
      });
      expect(emailLogCreateMock).toHaveBeenCalledWith({
        data: {
          userId: 'u-2',
          to: 'alice@example.com',
          subject: '通知',
          type: 'report.received',
          status: 'sent',
          reason: '',
        },
      });
    });

    it('catches transport errors, logs failed status, and never throws', async () => {
      process.env.SMTP_HOST = 'smtp.example.com';
      process.env.SMTP_PORT = '587';
      process.env.SMTP_SECURE = 'false';
      sendMailTransportMock.mockRejectedValue(new Error('ECONNREFUSED'));

      const res = await service.sendMail({
        to: 'bob@example.com',
        subject: 'Fail Test',
        text: 'Body',
        type: 'email.test',
      });

      expect(res).toEqual({ sent: false, reason: 'ECONNREFUSED' });
      expect(emailLogCreateMock).toHaveBeenCalledWith({
        data: {
          userId: null,
          to: 'bob@example.com',
          subject: 'Fail Test',
          type: 'email.test',
          status: 'failed',
          reason: 'ECONNREFUSED',
        },
      });
    });

    it('still returns result when emailLog.create fails', async () => {
      emailLogCreateMock.mockRejectedValue(new Error('DB write error'));

      const res = await service.sendMail({
        to: 'u@example.com',
        subject: 'Log Fail',
        text: 'Body',
      });

      expect(res).toEqual({
        sent: false,
        skipped: true,
        reason: 'SMTP not configured',
      });
    });
  });
});
