import { describe, expect, it } from 'vitest';
import { defaultActionRegistry } from '@/common/actions';
import {
  assetKeyFromUrl,
  fileRefsForClient,
  MAX_INLINE_CLIENT_BYTES,
  publicAssetUrl,
  readFileValue,
  resolveR2KeyFromValue,
  safeFilename,
  stripFilesForStorage,
} from './assets';
import { createCloudActionRegistry } from './runActions';

function makeBucket() {
  const store = new Map<
    string,
    { bytes: Uint8Array; contentType?: string; size: number }
  >();
  const bucket = {
    async put(
      key: string,
      value: string | ArrayBuffer | Uint8Array,
      options?: { httpMetadata?: { contentType?: string } },
    ) {
      let bytes: Uint8Array;
      if (typeof value === 'string') bytes = new TextEncoder().encode(value);
      else if (value instanceof Uint8Array) bytes = value;
      else bytes = new Uint8Array(value);
      store.set(key, {
        bytes,
        contentType: options?.httpMetadata?.contentType,
        size: bytes.byteLength,
      });
      return {};
    },
    async get(key: string) {
      const item = store.get(key);
      if (!item) return null;
      const copy = item.bytes.slice();
      return {
        size: item.size,
        httpMetadata: { contentType: item.contentType },
        async arrayBuffer() {
          return copy.buffer.slice(
            copy.byteOffset,
            copy.byteOffset + copy.byteLength,
          );
        },
        async text() {
          return new TextDecoder().decode(copy);
        },
      };
    },
    async list({ prefix }: { prefix: string }) {
      return {
        objects: [...store.entries()]
          .filter(([key]) => key.startsWith(prefix))
          .map(([key, item]) => ({
            key,
            size: item.size,
            httpMetadata: { contentType: item.contentType },
          })),
      };
    },
  };
  return { bucket, store };
}

const workspaceEnv = (bucket: unknown) =>
  ({ FLOW_ASSETS: bucket }) as unknown as Env;

const baseMeta = { runId: 'run_x', flowId: 'flow_x', nodeId: 'node_x' };

describe('asset helpers', () => {
  it('builds and parses public asset urls', () => {
    const env = workspaceEnv({});
    const url = publicAssetUrl(env, 'flows/flow_x/a b.png');
    expect(url).toBe('https://flow-assets.ebichu.cc/flows/flow_x/a%20b.png');
    expect(assetKeyFromUrl(env, url)).toBe('flows/flow_x/a b.png');
  });

  it('resolves keys from file refs and urls', () => {
    const env = workspaceEnv({});
    expect(
      resolveR2KeyFromValue(env, {
        kind: 'file',
        key: 'flows/flow_x/a.txt',
        filename: 'a.txt',
        mime: 'text/plain',
        size: 3,
      }),
    ).toBe('flows/flow_x/a.txt');
    expect(
      resolveR2KeyFromValue(env, 'https://flow-assets.ebichu.cc/flows/flow_x/b.png'),
    ).toBe('flows/flow_x/b.png');
  });

  it('decodes data urls into bytes', async () => {
    const env = workspaceEnv({});
    const result = await readFileValue(
      env,
      'data:text/plain;base64,aGVsbG8=',
    );
    expect(result?.mime).toBe('text/plain');
    expect(new TextDecoder().decode(result?.bytes)).toBe('hello');
  });

  it('sanitizes filenames', () => {
    expect(safeFilename('../my file?.png')).toBe('.._my_file_.png');
  });

  it('strips File objects for storage but keeps metadata', () => {
    if (typeof File === 'undefined') return;
    const file = new File([new Uint8Array([1, 2, 3])], 'a.bin', {
      type: 'application/octet-stream',
    });
    const state = {
      upload: {
        kind: 'file',
        filename: 'a.bin',
        mime: 'application/octet-stream',
        size: 3,
        transient: true,
        file,
      },
    };

    const stripped = stripFilesForStorage(state) as {
      upload: Record<string, unknown>;
    };
    expect(stripped.upload.file).toBeUndefined();
    expect(stripped.upload.transient).toBe(true);
    expect(() => JSON.stringify(stripped)).not.toThrow();
  });

  it('reads a FileRef that holds an in-memory File', async () => {
    if (typeof File === 'undefined') return;
    const file = new File([new Uint8Array([1, 2, 3])], 'a.bin', {
      type: 'application/octet-stream',
    });
    const result = await readFileValue(workspaceEnv({}), {
      kind: 'file',
      filename: 'a.bin',
      mime: 'application/octet-stream',
      size: 3,
      transient: true,
      file,
    });
    expect([...new Uint8Array(result!.bytes)]).toEqual([1, 2, 3]);
  });

  it('returns metadata only for large transient files', async () => {
    if (typeof File === 'undefined') return;
    const file = new File(
      [new Uint8Array(MAX_INLINE_CLIENT_BYTES + 1)],
      'big.bin',
      { type: 'application/octet-stream' },
    );
    const result = (await fileRefsForClient({
      big: {
        kind: 'file',
        filename: 'big.bin',
        mime: 'application/octet-stream',
        size: file.size,
        transient: true,
        file,
      },
    })) as { big: Record<string, unknown> };
    expect(result.big.dataUrl).toBeUndefined();
    expect(result.big.transient).toBe(true);
    expect(result.big.file).toBeUndefined();
  });

  it('converts in-memory files to data URLs for the client', async () => {
    if (typeof File === 'undefined') return;
    const file = new File([new Uint8Array([1, 2, 3])], 'a.bin', {
      type: 'application/octet-stream',
    });
    const result = (await fileRefsForClient({
      upload: {
        kind: 'file',
        filename: 'a.bin',
        mime: 'application/octet-stream',
        size: 3,
        transient: true,
        file,
      },
    })) as { upload: Record<string, unknown> };
    expect(result.upload.file).toBeUndefined();
    expect(String(result.upload.dataUrl)).toBe(
      'data:application/octet-stream;base64,AQID',
    );
  });
});

describe('demo r2 mock', () => {
  const meta = {
    runId: '',
    flowId: 'flow_demo',
    nodeId: 'node_a',
    stepId: 'step_a',
  };
  const ctx = (config: Record<string, unknown>, vars = {}) => ({
    config,
    vars,
    meta,
    signal: new AbortController().signal,
  });

  it('writes and reads text objects', async () => {
    const put = defaultActionRegistry.get('r2.putObject')!;
    const get = defaultActionRegistry.get('r2.getObject')!;

    const putResult = await put.execute(
      ctx({
        key: 'note.json',
        body: '{"ok":true}',
        contentType: 'application/json',
      }) as never,
    );
    const ref = putResult.value as Record<string, unknown>;
    expect(ref.kind).toBe('file');
    expect(ref.key).toBe('flows/flow_demo/note.json');
    expect(String(ref.dataUrl)).toContain('data:application/json');

    const getResult = await get.execute(
      ctx({ key: 'flows/flow_demo/note.json' }) as never,
    );
    const value = getResult.value as Record<string, unknown>;
    expect(value.body).toBe('{"ok":true}');
    expect(value.json).toEqual({ ok: true });
    expect((value.file as Record<string, unknown>).kind).toBe('file');
  });

  it('writes a file variable and reads it back directly', async () => {
    const put = defaultActionRegistry.get('r2.putObject')!;
    const get = defaultActionRegistry.get('r2.getObject')!;
    const vars = {
      upload: {
        kind: 'file',
        filename: 'hello.txt',
        mime: 'text/plain',
        size: 5,
        dataUrl: 'data:text/plain;base64,aGVsbG8=',
      },
    };

    const putResult = await put.execute(
      ctx({ source: 'vars.upload' }, vars) as never,
    );
    expect((putResult.value as Record<string, unknown>).key).toBe(
      'flows/flow_demo/node_a/hello.txt',
    );

    const getResult = await get.execute(
      ctx({ source: 'vars.upload' }, vars) as never,
    );
    const value = getResult.value as Record<string, unknown>;
    expect(value.body).toBe('hello');
    expect(value.mime).toBe('text/plain');
  });

  it('errors when the file variable is unreadable', async () => {
    const put = defaultActionRegistry.get('r2.putObject')!;
    await expect(
      put.execute(ctx({ source: 'vars.missing' }) as never),
    ).rejects.toThrow('无法从文件变量读取文件');
  });
});

describe('cloud file actions', () => {
  const context = (config: Record<string, unknown>, vars = {}) => ({
    config,
    vars,
    meta: { ...baseMeta, stepId: 'step_x' },
    signal: new AbortController().signal,
  });

  it('r2.putObject uploads a file variable and returns a FileRef', async () => {
    const { bucket, store } = makeBucket();
    const registry = createCloudActionRegistry(workspaceEnv(bucket), baseMeta);
    const vars = {
      upload: {
        kind: 'file',
        filename: 'note.txt',
        mime: 'text/plain',
        size: 5,
        dataUrl: 'data:text/plain;base64,aGVsbG8=',
      },
    };

    const result = await registry
      .get('r2.putObject')!
      .execute(context({ source: 'vars.upload', key: 'out.txt' }, vars) as never);

    const value = result.value as Record<string, unknown>;
    expect(value.kind).toBe('file');
    expect(String(value.key)).toBe('flows/flow_x/out.txt');
    const stored = store.get('flows/flow_x/out.txt');
    expect(stored?.contentType).toBe('text/plain');
    expect(new TextDecoder().decode(stored?.bytes)).toBe('hello');
  });

  it('r2.putObject scopes an empty key to the node under the flow', async () => {
    const { bucket } = makeBucket();
    const registry = createCloudActionRegistry(workspaceEnv(bucket), baseMeta);
    const vars = {
      upload: {
        kind: 'file',
        filename: 'report.txt',
        mime: 'text/plain',
        size: 5,
        dataUrl: 'data:text/plain;base64,aGVsbG8=',
      },
    };

    const result = await registry
      .get('r2.putObject')!
      .execute(context({ source: 'vars.upload' }, vars) as never);

    expect((result.value as Record<string, unknown>).key).toBe(
      'flows/flow_x/node_x/report.txt',
    );
  });

  it('r2.putObject errors when the file variable is unreadable', async () => {
    const { bucket } = makeBucket();
    const registry = createCloudActionRegistry(workspaceEnv(bucket), baseMeta);
    await expect(
      registry
        .get('r2.putObject')!
        .execute(context({ source: 'vars.missing' }) as never),
    ).rejects.toThrow('无法从文件变量读取文件');
  });

  it('r2.getObject returns text body and a FileRef', async () => {
    const { bucket } = makeBucket();
    await bucket.put('flows/flow_x/data.json', '{"ok":true}', {
      httpMetadata: { contentType: 'application/json' },
    });
    const registry = createCloudActionRegistry(workspaceEnv(bucket), baseMeta);

    const result = await registry
      .get('r2.getObject')!
      .execute(context({ key: 'flows/flow_x/data.json' }) as never);

    const value = result.value as Record<string, unknown>;
    expect(value.mime).toBe('application/json');
    expect(value.body).toBe('{"ok":true}');
    expect(value.json).toEqual({ ok: true });
    expect((value.file as Record<string, unknown>).kind).toBe('file');
  });

  it('http.request returns a transient FileRef without writing to R2', async () => {
    const { bucket, store } = makeBucket();
    const registry = createCloudActionRegistry(workspaceEnv(bucket), baseMeta);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      })) as unknown as typeof fetch;

    try {
      const result = await registry.get('http.request')!.execute(
        context({
          url: 'https://example.com/logo.png',
          responseType: 'file',
        }) as never,
      );
      const value = result.value as Record<string, unknown>;
      const file = value.file as Record<string, unknown>;
      expect(file.kind).toBe('file');
      expect(file.mime).toBe('image/png');
      expect(file.size).toBe(4);
      expect(file.transient).toBe(true);
      expect(file.dataUrl).toBeUndefined();
      if (typeof File !== 'undefined') {
        expect(file.file).toBeInstanceOf(File);
      }
      expect(store.size).toBe(0);
      expect(value.body).toBeUndefined();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('http.request persists the file when persist is enabled', async () => {
    const { bucket, store } = makeBucket();
    const registry = createCloudActionRegistry(workspaceEnv(bucket), baseMeta);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      })) as unknown as typeof fetch;

    try {
      const result = await registry.get('http.request')!.execute(
        context({
          url: 'https://example.com/logo.png',
          responseType: 'file',
          persist: true,
          key: 'downloads/logo.png',
        }) as never,
      );
      const file = (result.value as Record<string, unknown>).file as Record<
        string,
        unknown
      >;
      expect((result.value as Record<string, unknown>).key).toBe(
        'flows/flow_x/downloads/logo.png',
      );
      expect(file.key).toBe('flows/flow_x/downloads/logo.png');
      expect(file.transient).toBeUndefined();
      const stored = store.get('flows/flow_x/downloads/logo.png');
      expect(stored?.contentType).toBe('image/png');
      expect([...(stored?.bytes ?? [])]).toEqual([1, 2, 3, 4]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('email.send resolves image names for the html template', async () => {
    const { bucket } = makeBucket();
    const registry = createCloudActionRegistry(workspaceEnv(bucket), baseMeta);
    const vars = {
      logo: {
        kind: 'file',
        filename: 'logo.png',
        mime: 'image/png',
        size: 3,
        key: 'flows/flow_x/node_x/logo.png',
      },
    };

    const result = await registry.get('email.send')!.execute(
      context(
        {
          to: 'team@example.com',
          html: '<img src="{{ images.logo }}" />',
          images: { logo: '{{ vars.logo.key }}' },
        },
        vars,
      ) as never,
    );

    expect((result.value as Record<string, unknown>).images).toEqual(['logo']);
  });
});
