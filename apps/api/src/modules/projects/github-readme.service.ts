import {
  BadGatewayException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import sanitizeHtml from 'sanitize-html';
import { PrismaService } from '../../prisma/prisma.service';

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SUCCESS_TTL = 10 * 60 * 1000;
const MISS_TTL = 2 * 60 * 1000;

export interface Readme {
  path: string;
  html: string;
}

interface Cached {
  expires: number;
  readme?: Readme;
  failure?: { status: number; message: string };
}

interface CachedTree {
  expires: number;
  files?: { path: string }[];
  failure?: { status: number; message: string };
}

interface CachedFile {
  expires: number;
  doc?: Readme;
  failure?: { status: number; message: string };
}

/**
 * 介绍来自仓库 README，查找顺序与 GitHub 一致：
 * .github/、仓库根目录、docs/，每个目录内按 README.md、README.rst、README.txt 等同名文件匹配。
 * 直接使用 GitHub 的 readme 接口，它就是按这个顺序选文件并渲染的。
 */
@Injectable()
export class GithubReadmeService {
  private readonly cache = new Map<string, Cached>();
  private readonly inflight = new Map<string, Promise<Cached>>();
  private readonly treeCache = new Map<string, CachedTree>();
  private readonly fileCache = new Map<string, CachedFile>();

  constructor(private readonly prisma: PrismaService) {}

  async forProject(projectId: string): Promise<Readme> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { githubRepo: true },
    });
    if (!project) throw new NotFoundException('项目不存在');
    if (!project.githubRepo)
      throw new NotFoundException('尚未关联 GitHub 仓库');
    if (!REPO_PATTERN.test(project.githubRepo)) {
      throw new NotFoundException('关联的仓库地址无效');
    }
    return this.unwrap(await this.loadCached(project.githubRepo));
  }

  /** 仓库里的文档文件。只列 markdown / rst / txt，不把正文存进数据库。 */
  async listDocs(
    projectId: string,
  ): Promise<{ repo: string; files: { path: string }[] }> {
    const repo = await this.repoOf(projectId);
    const hit = this.treeCache.get(repo);
    if (hit && hit.expires > Date.now())
      return { repo, files: this.unwrapTree(hit) };
    try {
      const files = await this.loadTree(repo);
      this.treeCache.set(repo, { expires: Date.now() + SUCCESS_TTL, files });
      return { repo, files };
    } catch (error) {
      if (error instanceof NotFoundException) {
        this.treeCache.set(repo, {
          expires: Date.now() + MISS_TTL,
          failure: { status: 404, message: error.message },
        });
      }
      throw error;
    }
  }

  async readDoc(projectId: string, rawPath: string): Promise<Readme> {
    const path = safeDocPath(rawPath);
    if (!path) throw new NotFoundException('文档不存在');
    const listed = await this.listDocs(projectId);
    if (!listed.files.some((file) => file.path === path))
      throw new NotFoundException('文档不存在');
    const key = `${listed.repo}\0${path}`;
    const hit = this.fileCache.get(key);
    if (hit && hit.expires > Date.now()) return this.unwrapFile(hit);
    try {
      const doc = await this.loadFile(listed.repo, path);
      this.fileCache.set(key, { expires: Date.now() + SUCCESS_TTL, doc });
      return doc;
    } catch (error) {
      if (error instanceof NotFoundException) {
        this.fileCache.set(key, {
          expires: Date.now() + MISS_TTL,
          failure: { status: 404, message: error.message },
        });
      }
      throw error;
    }
  }

  private async repoOf(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { githubRepo: true },
    });
    if (!project) throw new NotFoundException('项目不存在');
    if (!project.githubRepo)
      throw new NotFoundException('尚未关联 GitHub 仓库');
    if (!REPO_PATTERN.test(project.githubRepo))
      throw new NotFoundException('关联的仓库地址无效');
    return project.githubRepo;
  }

  private async loadTree(repo: string): Promise<{ path: string }[]> {
    const url = `https://api.github.com/repos/${repo}/git/trees/HEAD?recursive=1`;
    let res: Response;
    try {
      res = await fetch(url, {
        headers: this.headers('application/vnd.github+json'),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new BadGatewayException('连接 GitHub 失败');
    }
    if (res.status === 404)
      throw new NotFoundException('仓库不存在、为私有，或无法读取文件列表');
    if (res.status === 403 || res.status === 429)
      throw new ServiceUnavailableException('GitHub 请求过于频繁，请稍后再试');
    if (!res.ok) throw new BadGatewayException('获取 GitHub 文档列表失败');
    const body = (await res.json()) as {
      tree?: { path?: string; type?: string }[];
    };
    return (body.tree ?? [])
      .map((item) =>
        item.type === 'blob' && item.path ? safeDocPath(item.path) : null,
      )
      .filter((path): path is string => !!path)
      .sort((a, b) => a.localeCompare(b))
      .slice(0, 200)
      .map((path) => ({ path }));
  }

  private async loadFile(repo: string, path: string): Promise<Readme> {
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    const url = `https://api.github.com/repos/${repo}/contents/${encoded}`;
    const markdown = /\.(md|markdown|rst)$/i.test(path);
    let res: Response;
    try {
      res = await fetch(url, {
        headers: this.headers(
          markdown
            ? 'application/vnd.github.html'
            : 'application/vnd.github.raw',
        ),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new BadGatewayException('连接 GitHub 失败');
    }
    if (res.status === 404) throw new NotFoundException('文档不存在');
    if (res.status === 403 || res.status === 429)
      throw new ServiceUnavailableException('GitHub 请求过于频繁，请稍后再试');
    if (!res.ok) throw new BadGatewayException('获取 GitHub 文档失败');
    const raw = await res.text();
    const html = markdown
      ? sanitize(rewriteRelative(raw, repo, path, 'HEAD'))
      : `<pre>${escapeText(raw)}</pre>`;
    return { path, html };
  }

  private unwrapTree(entry: CachedTree): { path: string }[] {
    if (entry.files) return entry.files;
    const failure = entry.failure ?? {
      status: 502,
      message: '获取 GitHub 文档列表失败',
    };
    if (failure.status === 404) throw new NotFoundException(failure.message);
    throw new BadGatewayException(failure.message);
  }

  private unwrapFile(entry: CachedFile): Readme {
    if (entry.doc) return entry.doc;
    const failure = entry.failure ?? {
      status: 502,
      message: '获取 GitHub 文档失败',
    };
    if (failure.status === 404) throw new NotFoundException(failure.message);
    throw new BadGatewayException(failure.message);
  }

  private async loadCached(repo: string): Promise<Cached> {
    const hit = this.cache.get(repo);
    if (hit && hit.expires > Date.now()) return hit;

    let job = this.inflight.get(repo);
    if (!job) {
      job = this.load(repo).finally(() => this.inflight.delete(repo));
      this.inflight.set(repo, job);
    }
    return job;
  }

  private async load(repo: string): Promise<Cached> {
    const url = `https://api.github.com/repos/${repo}/readme`;
    let metaRes: Response;
    let htmlRes: Response;
    try {
      [metaRes, htmlRes] = await Promise.all([
        fetch(url, {
          headers: this.headers('application/vnd.github+json'),
          signal: AbortSignal.timeout(10000),
        }),
        fetch(url, {
          headers: this.headers('application/vnd.github.html'),
          signal: AbortSignal.timeout(10000),
        }),
      ]);
    } catch {
      throw new BadGatewayException('连接 GitHub 失败');
    }

    if (metaRes.status === 404 || htmlRes.status === 404) {
      return this.remember(repo, {
        expires: Date.now() + MISS_TTL,
        failure: {
          status: 404,
          message:
            '未找到 README。仓库不存在、为私有，或在 .github/、根目录、docs/ 中都没有 README.md、README.rst、README.txt',
        },
      });
    }
    if (
      metaRes.status === 403 ||
      metaRes.status === 429 ||
      htmlRes.status === 403
    ) {
      throw new ServiceUnavailableException('GitHub 请求过于频繁，请稍后再试');
    }
    if (!metaRes.ok || !htmlRes.ok) {
      throw new BadGatewayException('获取 GitHub 介绍失败');
    }

    const meta = (await metaRes.json()) as {
      path?: string;
      download_url?: string | null;
    };
    const rawHtml = await htmlRes.text();
    const path = meta.path || 'README';
    const ref = refOf(meta.download_url, repo, path);
    const html = sanitize(rewriteRelative(rawHtml, repo, path, ref));
    return this.remember(repo, {
      expires: Date.now() + SUCCESS_TTL,
      readme: { path, html },
    });
  }

  private remember(repo: string, entry: Cached): Cached {
    this.cache.set(repo, entry);
    return entry;
  }

  private unwrap(entry: Cached): Readme {
    if (entry.readme) return entry.readme;
    const failure = entry.failure ?? {
      status: 502,
      message: '获取 GitHub 介绍失败',
    };
    if (failure.status === 404) throw new NotFoundException(failure.message);
    throw new BadGatewayException(failure.message);
  }

  private headers(accept: string): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: accept,
      'User-Agent': 'pm-platform',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (process.env.GITHUB_TOKEN)
      headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    return headers;
  }
}

function refOf(
  downloadUrl: string | null | undefined,
  repo: string,
  path: string,
): string {
  if (!downloadUrl) return 'HEAD';
  const pathname = decodeURIComponent(new URL(downloadUrl).pathname);
  const marker = `/${repo}/`;
  const at = pathname.indexOf(marker);
  if (at < 0) return 'HEAD';
  const rest = pathname.slice(at + marker.length);
  const suffix = `/${path}`;
  return rest.endsWith(suffix) ? rest.slice(0, -suffix.length) : 'HEAD';
}

/** README 里的相对链接、图片改写到 GitHub，避免落到本站 */
function rewriteRelative(
  html: string,
  repo: string,
  readmePath: string,
  ref: string,
): string {
  const dir = readmePath.includes('/')
    ? readmePath.slice(0, readmePath.lastIndexOf('/'))
    : '';
  const resolve = (href: string, kind: 'link' | 'img') => {
    if (!href || href.startsWith('#') || /^(https?:|mailto:)/i.test(href))
      return href;
    const rooted = href.startsWith('/');
    const base = rooted ? href.slice(1) : `${dir ? `${dir}/` : ''}${href}`;
    const parts: string[] = [];
    for (const part of base.split('/')) {
      if (part === '' || part === '.') continue;
      if (part === '..') parts.pop();
      else parts.push(part);
    }
    const path = parts.join('/');
    if (kind === 'img')
      return `https://raw.githubusercontent.com/${repo}/${ref}/${path}`;
    return `https://github.com/${repo}/blob/${ref}/${path}`;
  };
  return html
    .replace(
      /href="([^"]*)"/g,
      (_, href: string) => `href="${resolve(href, 'link')}"`,
    )
    .replace(
      /src="([^"]*)"/g,
      (_, src: string) => `src="${resolve(src, 'img')}"`,
    );
}

const DOC_EXT = /\.(md|markdown|rst|txt|adoc)$/i;
const SKIP_DIR = new Set(['node_modules', 'vendor', 'dist']);

function safeDocPath(raw: string): string | null {
  const path = raw.trim();
  if (
    !path ||
    path.length > 400 ||
    path.startsWith('/') ||
    path.includes('\\') ||
    path.includes('\0')
  )
    return null;
  const parts = path.split('/');
  if (
    parts.some(
      (part) =>
        part === '' || part === '.' || part === '..' || SKIP_DIR.has(part),
    )
  )
    return null;
  return DOC_EXT.test(path) ? path : null;
}

function escapeText(text: string): string {
  return text.replace(/[&<>]/g, (char) =>
    char === '&' ? '&amp;' : char === '<' ? '&lt;' : '&gt;',
  );
}

function sanitize(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat([
      'img',
      'details',
      'summary',
      'del',
      'ins',
      'kbd',
      'input',
    ]),
    allowedAttributes: {
      a: ['href', 'id', 'target', 'rel'],
      img: ['src', 'alt', 'title', 'width', 'height'],
      code: ['class'],
      span: ['class'],
      div: ['class'],
      pre: ['class'],
      h1: ['id'],
      h2: ['id'],
      h3: ['id'],
      h4: ['id'],
      h5: ['id'],
      h6: ['id'],
      ol: ['start'],
      td: ['colspan', 'rowspan', 'align'],
      th: ['colspan', 'rowspan', 'align'],
      input: ['type', 'checked', 'disabled'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, target: '_blank', rel: 'noreferrer noopener' },
      }),
      input: (_tagName, attribs) => ({
        tagName: 'input',
        attribs:
          attribs.type === 'checkbox'
            ? {
                type: 'checkbox',
                disabled: 'disabled',
                ...(attribs.checked ? { checked: 'checked' } : {}),
              }
            : { type: 'checkbox', disabled: 'disabled' },
      }),
    },
  });
}
