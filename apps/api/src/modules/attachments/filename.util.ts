import { BadRequestException } from '@nestjs/common';
import * as crypto from 'node:crypto';
import * as path from 'node:path';

const MAX_ORIGINAL_NAME_LENGTH = 200;
const SAFE_EXT_PATTERN = /^\.[a-zA-Z0-9]{1,10}$/;
const SAFE_MIME_PATTERN = /^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/;

function stripControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      out += input[i];
    }
  }
  return out;
}

/**
 * 清洗用户上传的原始文件名：去除控制字符、路径分隔符与 `..`，
 * 仅保留最后一个路径段；清洗后为空则回退为 `'file'`。
 */
export function sanitizeOriginalName(raw: string | undefined | null): string {
  const cleaned = stripControlChars(String(raw ?? '')).replace(/\\/g, '/');
  const segments = cleaned.split('/').filter((seg) => seg.length > 0);
  let base = segments.length > 0 ? segments[segments.length - 1] : '';

  base = base
    .replace(/[/\\]/g, '')
    .replace(/\.{2,}/g, '.')
    .trim();
  base = base.replace(/^\.+/, '').trim();

  if (base.length > MAX_ORIGINAL_NAME_LENGTH) {
    const ext = path.extname(base);
    if (ext && ext.length <= 16 && ext.length < MAX_ORIGINAL_NAME_LENGTH) {
      const stem = base
        .slice(0, MAX_ORIGINAL_NAME_LENGTH - ext.length)
        .replace(/\.+$/, '');
      base = stem ? `${stem}${ext}` : base.slice(0, MAX_ORIGINAL_NAME_LENGTH);
    } else {
      base = base.slice(0, MAX_ORIGINAL_NAME_LENGTH);
    }
    base = base
      .replace(/\.{2,}/g, '.')
      .replace(/^\.+/, '')
      .trim();
  }

  return base || 'file';
}

/** 生成落盘文件名：随机 UUID + 安全扩展名（若存在且合规）。 */
export function buildStoredName(sanitizedOriginalName: string): string {
  const uuid = crypto.randomUUID();
  const ext = path.extname(sanitizedOriginalName);
  if (SAFE_EXT_PATTERN.test(ext)) {
    return `${uuid}${ext.toLowerCase()}`;
  }
  return uuid;
}

/** 校验落盘路径必须严格位于 storageRoot 目录内部，防止路径穿越。 */
export function resolveSafeFilePath(
  storageRoot: string,
  storedName: string,
): string {
  if (
    !storedName ||
    storedName.includes('/') ||
    storedName.includes('\\') ||
    storedName.includes('..') ||
    storedName.includes('\0')
  ) {
    throw new BadRequestException('非法附件文件名');
  }
  const root = path.resolve(storageRoot);
  const target = path.resolve(root, storedName);
  const rel = path.relative(root, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new BadRequestException('非法附件路径');
  }
  return target;
}

/** 构造安全的 RFC 5987 Content-Disposition 响应头（永不含 `..`、`/`、`\` 或换行）。 */
export function buildContentDisposition(originalName: string): string {
  const safeName = sanitizeOriginalName(originalName);

  const rawAscii = safeName
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\/;]/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.+/, '')
    .trim();

  const ext = path.extname(rawAscii);
  const stem = ext ? rawAscii.slice(0, -ext.length) : rawAscii;
  const asciiFallback =
    stem && /[a-zA-Z0-9]/.test(stem)
      ? rawAscii
      : `file${SAFE_EXT_PATTERN.test(ext) ? ext : ''}`;

  const encoded = encodeURIComponent(safeName).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );

  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

/** 清洗 Content-Type，避免头部注入。 */
export function sanitizeMimeType(raw: string | undefined | null): string {
  const base = stripControlChars(String(raw ?? ''))
    .split(';')[0]
    .trim();
  if (SAFE_MIME_PATTERN.test(base)) {
    return base;
  }
  return 'application/octet-stream';
}
