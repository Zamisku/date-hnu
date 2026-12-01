import { Injectable, Logger } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { PrismaService } from '../../prisma/prisma.service';

export interface EmailStatus {
  configured: boolean;
  host?: string;
  from?: string;
}

export interface SendMailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
  type?: string;
  userId?: string;
}

export interface EmailSendResult {
  sent: boolean;
  skipped?: boolean;
  reason?: string;
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(private readonly prisma: PrismaService) {}

  private readConfig() {
    const host = process.env.SMTP_HOST?.trim() || '';
    const parsedPort = Number(process.env.SMTP_PORT || 587);
    const port =
      Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 587;
    const rawSecure = process.env.SMTP_SECURE?.trim().toLowerCase();
    const secure =
      rawSecure === 'true'
        ? true
        : rawSecure === 'false'
          ? false
          : port === 465;
    const user = process.env.SMTP_USER?.trim() || '';
    const pass = process.env.SMTP_PASS || '';
    const from =
      process.env.SMTP_FROM?.trim() || user || 'noreply@pm-platform.local';
    return { host, port, secure, user, pass, from };
  }

  getStatus(): EmailStatus {
    const { host, from } = this.readConfig();
    if (!host) {
      return { configured: false };
    }
    return { configured: true, host, from };
  }

  async sendMail(input: SendMailInput): Promise<EmailSendResult> {
    const { host, port, secure, user, pass, from } = this.readConfig();
    const to = input.to.trim();

    if (!host) {
      const reason = 'SMTP not configured';
      await this.recordLog({
        userId: input.userId ?? null,
        to,
        subject: input.subject,
        type: input.type ?? '',
        status: 'skipped',
        reason,
      });
      return { sent: false, skipped: true, reason };
    }

    if (!to) {
      const reason = 'Recipient email is empty';
      await this.recordLog({
        userId: input.userId ?? null,
        to: '',
        subject: input.subject,
        type: input.type ?? '',
        status: 'skipped',
        reason,
      });
      return { sent: false, skipped: true, reason };
    }

    try {
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure,
        ...(user ? { auth: { user, pass } } : {}),
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 10000,
      });

      await transporter.sendMail({
        from,
        to,
        subject: input.subject,
        text: input.text,
        ...(input.html ? { html: input.html } : {}),
      });

      await this.recordLog({
        userId: input.userId ?? null,
        to,
        subject: input.subject,
        type: input.type ?? '',
        status: 'sent',
        reason: '',
      });
      return { sent: true };
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Failed to send email to ${to}: ${reason}`);
      await this.recordLog({
        userId: input.userId ?? null,
        to,
        subject: input.subject,
        type: input.type ?? '',
        status: 'failed',
        reason,
      });
      return { sent: false, reason };
    }
  }

  private async recordLog(data: {
    userId: string | null;
    to: string;
    subject: string;
    type: string;
    status: 'sent' | 'skipped' | 'failed';
    reason: string;
  }) {
    try {
      await this.prisma.emailLog.create({ data });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Failed to write email log: ${msg}`);
    }
  }
}
