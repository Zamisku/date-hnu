import {
  BadGatewayException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { GithubReadmeService } from './github-readme.service';

describe('GithubReadmeService', () => {
  let service: GithubReadmeService;
  let projectFindUniqueMock: jest.Mock<Promise<unknown>, [unknown]>;
  let fetchSpy: jest.SpyInstance<
    Promise<Response>,
    [input: string | URL | Request, init?: RequestInit]
  >;
  const origGithubToken = process.env.GITHUB_TOKEN;

  beforeEach(async () => {
    delete process.env.GITHUB_TOKEN;
    projectFindUniqueMock = jest.fn<Promise<unknown>, [unknown]>();
    fetchSpy = jest.spyOn(global, 'fetch');
    jest
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation(() => new AbortController().signal);

    const moduleRef = await Test.createTestingModule({
      providers: [
        GithubReadmeService,
        {
          provide: PrismaService,
          useValue: {
            project: { findUnique: projectFindUniqueMock },
          },
        },
      ],
    }).compile();

    service = moduleRef.get(GithubReadmeService);
  });

  afterEach(() => {
    if (origGithubToken === undefined) {
      delete process.env.GITHUB_TOKEN;
    } else {
      process.env.GITHUB_TOKEN = origGithubToken;
    }
    jest.restoreAllMocks();
  });

  describe('forProject', () => {
    it('throws NotFoundException when project is missing, has no repo, or has invalid repo format', async () => {
      projectFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.forProject('p-1')).rejects.toThrow(
        new NotFoundException('项目不存在'),
      );

      projectFindUniqueMock.mockResolvedValueOnce({ githubRepo: '' });
      await expect(service.forProject('p-1')).rejects.toThrow(
        new NotFoundException('尚未关联 GitHub 仓库'),
      );

      projectFindUniqueMock.mockResolvedValueOnce({
        githubRepo: 'https://github.com/org/repo',
      });
      await expect(service.forProject('p-1')).rejects.toThrow(
        new NotFoundException('关联的仓库地址无效'),
      );
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('works without GITHUB_TOKEN, extracts branch ref, rewrites relative links/images, and sanitizes XSS', async () => {
      projectFindUniqueMock.mockResolvedValue({ githubRepo: 'org/repo' });

      const rawHtml = [
        '<h1 id="top">Title</h1>',
        '<script>alert(1)</script>',
        '<a href="guide.md#sec" onclick="evil()">Guide</a>',
        '<a href="/ROOT.md">Root</a>',
        '<a href="../up.md">Up</a>',
        '<a href="#top">Anchor</a>',
        '<a href="https://example.com">Ext</a>',
        '<a href="mailto:hi@example.com">Mail</a>',
        "<a href='javascript:alert(2)'>BadLink</a>",
        '<img src="./img/arch.png" alt="Arch" />',
        '<img src="/assets/logo.png" />',
        '<input type="checkbox" checked="checked" />',
        '<input type="text" />',
      ].join('');

      fetchSpy
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              path: 'docs/README.md',
              download_url:
                'https://raw.githubusercontent.com/org/repo/feat/v1/docs/README.md',
            }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(new Response(rawHtml, { status: 200 }));

      const res = await service.forProject('p-1');

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      const firstInit = fetchSpy.mock.calls[0]?.[1];
      const firstHeaders = firstInit?.headers as Record<string, string>;
      expect(firstHeaders.Authorization).toBeUndefined();
      expect(firstHeaders['User-Agent']).toBe('pm-platform');

      expect(res.path).toBe('docs/README.md');
      expect(res.html).not.toContain('<script>');
      expect(res.html).not.toContain('onclick');
      expect(res.html).not.toContain('javascript:');
      expect(res.html).toContain(
        '<a target="_blank" rel="noreferrer noopener">BadLink</a>',
      );
      expect(res.html).toContain(
        'href="https://github.com/org/repo/blob/feat/v1/docs/guide.md#sec"',
      );
      expect(res.html).toContain(
        'href="https://github.com/org/repo/blob/feat/v1/ROOT.md"',
      );
      expect(res.html).toContain(
        'href="https://github.com/org/repo/blob/feat/v1/up.md"',
      );
      expect(res.html).toContain('href="#top"');
      expect(res.html).toContain('href="https://example.com"');
      expect(res.html).toContain('href="mailto:hi@example.com"');
      expect(res.html).toContain('target="_blank"');
      expect(res.html).toContain('rel="noreferrer noopener"');
      expect(res.html).toContain(
        'src="https://raw.githubusercontent.com/org/repo/feat/v1/docs/img/arch.png"',
      );
      expect(res.html).toContain(
        'src="https://raw.githubusercontent.com/org/repo/feat/v1/assets/logo.png"',
      );
      expect(res.html).toContain(
        '<input type="checkbox" disabled="disabled" checked="checked" />',
      );
    });

    it('includes Authorization Bearer header when GITHUB_TOKEN is set and falls back to HEAD ref when download_url is null or unmatched', async () => {
      process.env.GITHUB_TOKEN = 'ghp_secret';
      projectFindUniqueMock.mockResolvedValue({ githubRepo: 'org/repo-head' });

      fetchSpy
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              download_url: 'https://example.com/other/path',
            }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(
          new Response('<a href="sub/doc.md">Doc</a>', { status: 200 }),
        );

      const res = await service.forProject('p-2');
      const headers = fetchSpy.mock.calls[0]?.[1]?.headers as Record<
        string,
        string
      >;
      expect(headers.Authorization).toBe('Bearer ghp_secret');
      expect(res.path).toBe('README');
      expect(res.html).toContain(
        'href="https://github.com/org/repo-head/blob/HEAD/sub/doc.md"',
      );
    });

    it('uses SUCCESS_TTL cache and expires after 10 minutes via Date.now spy', async () => {
      let now = 1_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      projectFindUniqueMock.mockResolvedValue({ githubRepo: 'org/cached' });

      fetchSpy
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ path: 'README.md', download_url: null }),
            {
              status: 200,
            },
          ),
        )
        .mockResolvedValueOnce(new Response('<p>v1</p>', { status: 200 }));

      const first = await service.forProject('p-1');
      expect(first.html).toBe('<p>v1</p>');

      now += 9 * 60 * 1000;
      const second = await service.forProject('p-1');
      expect(second.html).toBe('<p>v1</p>');
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      now += 2 * 60 * 1000;
      fetchSpy
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ path: 'README.md', download_url: null }),
            {
              status: 200,
            },
          ),
        )
        .mockResolvedValueOnce(new Response('<p>v2</p>', { status: 200 }));

      const third = await service.forProject('p-1');
      expect(third.html).toBe('<p>v2</p>');
      expect(fetchSpy).toHaveBeenCalledTimes(4);
    });

    it('deduplicates concurrent inflight requests for the same repository', async () => {
      projectFindUniqueMock.mockResolvedValue({ githubRepo: 'org/inflight' });
      let resolveMeta!: (res: Response) => void;
      const metaPromise = new Promise<Response>((r) => {
        resolveMeta = r;
      });

      fetchSpy
        .mockReturnValueOnce(metaPromise)
        .mockResolvedValueOnce(new Response('<p>shared</p>', { status: 200 }));

      const p1 = service.forProject('p-1');
      const p2 = service.forProject('p-1');

      await new Promise((r) => setImmediate(r));
      resolveMeta(
        new Response(JSON.stringify({ path: 'README.md' }), { status: 200 }),
      );

      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1).toEqual(r2);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('caches 404 for MISS_TTL (2 minutes) and maps 403/429/5xx/network errors without caching', async () => {
      let now = 5_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      projectFindUniqueMock.mockResolvedValue({ githubRepo: 'org/errors' });

      // 404 cached for 2 minutes
      fetchSpy
        .mockResolvedValueOnce(new Response('', { status: 404 }))
        .mockResolvedValueOnce(new Response('', { status: 200 }));
      await expect(service.forProject('p-1')).rejects.toThrow(
        NotFoundException,
      );
      now += 60 * 1000;
      await expect(service.forProject('p-1')).rejects.toThrow(
        NotFoundException,
      );
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      // Expired 404 -> next call hits fetch again; test metaRes 200 + htmlRes 404 (cached for MISS_TTL)
      now += 2 * 60 * 1000;
      fetchSpy
        .mockResolvedValueOnce(new Response('{}', { status: 200 }))
        .mockResolvedValueOnce(new Response('', { status: 404 }));
      await expect(service.forProject('p-1')).rejects.toThrow(
        NotFoundException,
      );
      now += 60 * 1000;
      await expect(service.forProject('p-1')).rejects.toThrow(
        NotFoundException,
      );
      expect(fetchSpy).toHaveBeenCalledTimes(4);

      // Expired 404 -> 403 on metaRes (not cached) -> ServiceUnavailableException
      now += 2 * 60 * 1000;
      fetchSpy
        .mockResolvedValueOnce(new Response('', { status: 403 }))
        .mockResolvedValueOnce(new Response('', { status: 200 }));
      await expect(service.forProject('p-1')).rejects.toThrow(
        ServiceUnavailableException,
      );

      // 429 on metaRes (not cached) -> ServiceUnavailableException
      fetchSpy
        .mockResolvedValueOnce(new Response('', { status: 429 }))
        .mockResolvedValueOnce(new Response('', { status: 200 }));
      await expect(service.forProject('p-1')).rejects.toThrow(
        ServiceUnavailableException,
      );

      // 403 on htmlRes -> ServiceUnavailableException
      fetchSpy
        .mockResolvedValueOnce(new Response('{}', { status: 200 }))
        .mockResolvedValueOnce(new Response('', { status: 403 }));
      await expect(service.forProject('p-1')).rejects.toThrow(
        ServiceUnavailableException,
      );

      // 500 -> BadGatewayException
      fetchSpy
        .mockResolvedValueOnce(new Response('', { status: 500 }))
        .mockResolvedValueOnce(new Response('', { status: 200 }));
      await expect(service.forProject('p-1')).rejects.toThrow(
        new BadGatewayException('获取 GitHub 介绍失败'),
      );

      // htmlRes 429 -> BadGatewayException (current branch omits htmlRes.status === 429)
      fetchSpy
        .mockResolvedValueOnce(new Response('{}', { status: 200 }))
        .mockResolvedValueOnce(new Response('', { status: 429 }));
      await expect(service.forProject('p-1')).rejects.toThrow(
        new BadGatewayException('获取 GitHub 介绍失败'),
      );

      // network throw -> BadGatewayException('连接 GitHub 失败')
      fetchSpy.mockRejectedValueOnce(new Error('ECONNRESET'));
      await expect(service.forProject('p-1')).rejects.toThrow(
        new BadGatewayException('连接 GitHub 失败'),
      );
    });
  });

  describe('listDocs', () => {
    it('throws NotFoundException when project is missing, unlinked, or has invalid repo', async () => {
      projectFindUniqueMock.mockResolvedValueOnce(null);
      await expect(service.listDocs('p-1')).rejects.toThrow(
        new NotFoundException('项目不存在'),
      );

      projectFindUniqueMock.mockResolvedValueOnce({ githubRepo: '' });
      await expect(service.listDocs('p-1')).rejects.toThrow(
        new NotFoundException('尚未关联 GitHub 仓库'),
      );

      projectFindUniqueMock.mockResolvedValueOnce({ githubRepo: 'bad-repo' });
      await expect(service.listDocs('p-1')).rejects.toThrow(
        new NotFoundException('关联的仓库地址无效'),
      );
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('filters blobs by safeDocPath, sorts, caps at 200, and caches for SUCCESS_TTL', async () => {
      let now = 2_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      projectFindUniqueMock.mockResolvedValue({ githubRepo: 'org/docs' });

      const extraDocs = Array.from({ length: 205 }, (_, i) => ({
        type: 'blob',
        path: `z/doc-${String(i).padStart(3, '0')}.md`,
      }));
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            tree: [
              { type: 'tree', path: 'docs' },
              { type: 'blob', path: 'node_modules/pkg/README.md' },
              { type: 'blob', path: 'vendor/lib/doc.md' },
              { type: 'blob', path: 'dist/guide.md' },
              { type: 'blob', path: '../escape.md' },
              { type: 'blob', path: 'src/index.ts' },
              { type: 'blob', path: 'src/index.js' },
              { type: 'blob', path: 'assets/logo.png' },
              { type: 'blob', path: 'docs/b.rst' },
              { type: 'blob', path: 'README.txt' },
              { type: 'blob', path: 'manual.adoc' },
              { type: 'blob', path: 'a.markdown' },
              ...extraDocs,
            ],
          }),
          { status: 200 },
        ),
      );

      const first = await service.listDocs('p-1');
      expect(first.repo).toBe('org/docs');
      expect(first.files).toHaveLength(200);
      expect(first.files.slice(0, 5)).toEqual([
        { path: 'a.markdown' },
        { path: 'docs/b.rst' },
        { path: 'manual.adoc' },
        { path: 'README.txt' },
        { path: 'z/doc-000.md' },
      ]);
      expect(first.files.some((f) => f.path.endsWith('.js'))).toBe(false);

      now += 60 * 1000;
      const cached = await service.listDocs('p-1');
      expect(cached.files).toHaveLength(200);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // Advance past SUCCESS_TTL (10 minutes) -> fresh fetch issued
      now += 10 * 60 * 1000;
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            tree: [{ type: 'blob', path: 'refreshed.md' }],
          }),
          { status: 200 },
        ),
      );
      const refreshed = await service.listDocs('p-1');
      expect(refreshed.files).toEqual([{ path: 'refreshed.md' }]);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('caches 404 for MISS_TTL and maps 403/429/5xx/network failures', async () => {
      let now = 3_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      projectFindUniqueMock.mockResolvedValue({ githubRepo: 'org/tree-err' });

      fetchSpy.mockResolvedValueOnce(new Response('', { status: 404 }));
      await expect(service.listDocs('p-1')).rejects.toThrow(NotFoundException);
      now += 30 * 1000;
      await expect(service.listDocs('p-1')).rejects.toThrow(NotFoundException);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      now += 3 * 60 * 1000;
      fetchSpy.mockResolvedValueOnce(new Response('', { status: 403 }));
      await expect(service.listDocs('p-1')).rejects.toThrow(
        ServiceUnavailableException,
      );

      fetchSpy.mockResolvedValueOnce(new Response('', { status: 502 }));
      await expect(service.listDocs('p-1')).rejects.toThrow(
        new BadGatewayException('获取 GitHub 文档列表失败'),
      );

      fetchSpy.mockRejectedValueOnce(new Error('timeout'));
      await expect(service.listDocs('p-1')).rejects.toThrow(
        new BadGatewayException('连接 GitHub 失败'),
      );
    });
  });

  describe('readDoc', () => {
    it('rejects unsafe or non-doc paths before hitting DB or fetch', async () => {
      const badPaths = [
        '',
        '   ',
        '../secret.md',
        '/abs/path.md',
        'dir\\file.md',
        'dir\0file.md',
        'node_modules/a.md',
        'vendor/a.md',
        'dist/a.md',
        'dir//a.md',
        './a.md',
        'image.png',
        'src/index.js',
        `${'a'.repeat(398)}.md`,
      ];

      for (const bad of badPaths) {
        await expect(service.readDoc('p-1', bad)).rejects.toThrow(
          new NotFoundException('文档不存在'),
        );
      }
      expect(projectFindUniqueMock).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when file is not present in listed tree', async () => {
      projectFindUniqueMock.mockResolvedValue({ githubRepo: 'org/read' });
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ tree: [{ type: 'blob', path: 'README.md' }] }),
          { status: 200 },
        ),
      );

      await expect(service.readDoc('p-1', 'missing.md')).rejects.toThrow(
        new NotFoundException('文档不存在'),
      );
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('renders markdown/rst with rewriteRelative + sanitize, renders txt/adoc in escaped <pre>, encodes path segments, and expires cache after SUCCESS_TTL', async () => {
      let now = 4_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      projectFindUniqueMock.mockResolvedValue({ githubRepo: 'org/read-ok' });

      fetchSpy
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              tree: [
                { type: 'blob', path: 'docs/my guide.md' },
                { type: 'blob', path: 'docs/guide.rst' },
                { type: 'blob', path: 'notes.txt' },
                { type: 'blob', path: 'manual.adoc' },
              ],
            }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            '<p>Hi</p><script>x()</script><a href="other.md">O</a>',
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            '<p>RST</p><script>bad()</script><a href="intro.rst">Intro</a>',
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(new Response('a & b < c > d', { status: 200 }))
        .mockResolvedValueOnce(
          new Response('= Title & <note>', { status: 200 }),
        );

      const mdDoc = await service.readDoc('p-1', 'docs/my guide.md');
      expect(fetchSpy.mock.calls[1]?.[0]).toBe(
        'https://api.github.com/repos/org/read-ok/contents/docs/my%20guide.md',
      );
      expect(
        (fetchSpy.mock.calls[1]?.[1]?.headers as Record<string, string>).Accept,
      ).toBe('application/vnd.github.html');
      expect(mdDoc.html).not.toContain('<script>');
      expect(mdDoc.html).toContain(
        'href="https://github.com/org/read-ok/blob/HEAD/docs/other.md"',
      );

      const rstDoc = await service.readDoc('p-1', 'docs/guide.rst');
      expect(
        (fetchSpy.mock.calls[2]?.[1]?.headers as Record<string, string>).Accept,
      ).toBe('application/vnd.github.html');
      expect(rstDoc.html).not.toContain('<script>');
      expect(rstDoc.html).toContain(
        'href="https://github.com/org/read-ok/blob/HEAD/docs/intro.rst"',
      );

      const txtDoc = await service.readDoc('p-1', 'notes.txt');
      expect(
        (fetchSpy.mock.calls[3]?.[1]?.headers as Record<string, string>).Accept,
      ).toBe('application/vnd.github.raw');
      expect(txtDoc.html).toBe('<pre>a &amp; b &lt; c &gt; d</pre>');

      const adocDoc = await service.readDoc('p-1', 'manual.adoc');
      expect(
        (fetchSpy.mock.calls[4]?.[1]?.headers as Record<string, string>).Accept,
      ).toBe('application/vnd.github.raw');
      expect(adocDoc.html).toBe('<pre>= Title &amp; &lt;note&gt;</pre>');

      now += 60 * 1000;
      await expect(service.readDoc('p-1', 'notes.txt')).resolves.toEqual(
        txtDoc,
      );
      expect(fetchSpy).toHaveBeenCalledTimes(5);

      // Advance past SUCCESS_TTL (10 minutes) -> fresh fetch issued for expired fileCache
      now += 10 * 60 * 1000;
      fetchSpy
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              tree: [{ type: 'blob', path: 'notes.txt' }],
            }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(new Response('updated txt', { status: 200 }));

      const refreshedTxt = await service.readDoc('p-1', 'notes.txt');
      expect(refreshedTxt.html).toBe('<pre>updated txt</pre>');
      expect(fetchSpy).toHaveBeenCalledTimes(7);
    });

    it('caches file 404 for MISS_TTL and maps 429/500/network errors', async () => {
      let now = 6_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      projectFindUniqueMock.mockResolvedValue({ githubRepo: 'org/read-err' });

      fetchSpy
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ tree: [{ type: 'blob', path: 'a.md' }] }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(new Response('', { status: 404 }));

      await expect(service.readDoc('p-1', 'a.md')).rejects.toThrow(
        new NotFoundException('文档不存在'),
      );
      now += 30 * 1000;
      await expect(service.readDoc('p-1', 'a.md')).rejects.toThrow(
        new NotFoundException('文档不存在'),
      );
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      now += 3 * 60 * 1000;
      fetchSpy.mockResolvedValueOnce(new Response('', { status: 429 }));
      await expect(service.readDoc('p-1', 'a.md')).rejects.toThrow(
        ServiceUnavailableException,
      );

      fetchSpy.mockResolvedValueOnce(new Response('', { status: 500 }));
      await expect(service.readDoc('p-1', 'a.md')).rejects.toThrow(
        new BadGatewayException('获取 GitHub 文档失败'),
      );

      fetchSpy.mockRejectedValueOnce(new Error('network down'));
      await expect(service.readDoc('p-1', 'a.md')).rejects.toThrow(
        new BadGatewayException('连接 GitHub 失败'),
      );
    });
  });
});
