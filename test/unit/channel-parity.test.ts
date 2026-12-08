import { FinlightClient } from '../../src/client';
import { DEFAULTS, resolveConfig } from '../../src/config';
import { DEDUPE_CACHE_SIZE } from '../../src/dedupe';
import { FinlightValidationError } from '../../src/errors';
import { ARTICLE_FILTER_KEYS, RAW_FILTER_KEYS } from '../../src/params';
import { waitFor } from '../helpers/fake-clock';
import { KIT_API_KEY, loadFixture } from '../helpers/kit';
import { StreamProbe } from '../helpers/session-runner';
import { WsMock } from '../helpers/ws-mock';

/*
 * v3 channel parity: search, stream and rawStream share one filter set (contract.md 2.2, 3.2).
 */

let ws: WsMock;
beforeEach(async () => {
  ws = await new WsMock().start();
});
afterEach(async () => {
  await ws.stop();
});

/** The subscribe frame the SDK sends for these params. */
async function subscribeFrame(raw: boolean, params: Record<string, unknown>): Promise<unknown> {
  const probe = new StreamProbe(ws, { raw, params, nonce: 'n-1' }).start();
  try {
    const dial = await ws.nextDial();
    return await dial.conn!.next('subscribe frame');
  } finally {
    await probe.stop();
  }
}

describe('one filter set for every channel', () => {
  test('the 19 article filters and the raw subset, in kit order', () => {
    // contract.md 2.2 / 3.2 (kit 3.1.0-rc.2); an independent copy, not derived from the SDK.
    expect(ARTICLE_FILTER_KEYS).toEqual([
      'query',
      'sources',
      'optInSources',
      'excludeSources',
      'sourceTypes',
      'excludeSourceTypes',
      'languages',
      'tickers',
      'countries',
      'categories',
      'hasContent',
      'roles',
      'minRelevance',
      'sectors',
      'companyCountries',
      'exchanges',
      'eventTypes',
      'eventDirections',
      'minImportance',
    ]);
    expect(RAW_FILTER_KEYS).toEqual([
      'query',
      'sources',
      'excludeSources',
      'sourceTypes',
      'excludeSourceTypes',
      'languages',
    ]);
  });

  test('stream() sends every article filter plus its channel keys', async () => {
    const params = {
      query: 'ticker:XMPL',
      sources: ['a.example.com'],
      optInSources: ['b.example.com'],
      excludeSources: ['c.example.com'],
      sourceTypes: ['newswire'],
      excludeSourceTypes: ['blog'],
      languages: ['en', 'de'],
      tickers: ['XMPL'],
      countries: ['US'],
      categories: ['markets'],
      hasContent: true,
      roles: ['subject'],
      minRelevance: 0.5,
      sectors: ['technology'],
      companyCountries: ['US'],
      exchanges: ['XNAS'],
      eventTypes: ['earnings'],
      eventDirections: ['positive'],
      minImportance: 'high',
      include: ['companies'],
      includeUpdates: true,
    };
    expect(await subscribeFrame(false, params)).toEqual({ payloadVersion: 3, ...params, clientNonce: 'n-1' });
  });

  test('rawStream() sends the raw subset plus its channel keys', async () => {
    const params = {
      query: 'source:news.example.com',
      sources: ['a.example.com'],
      excludeSources: ['c.example.com'],
      sourceTypes: ['newswire'],
      excludeSourceTypes: ['blog'],
      languages: ['en'],
      includeUpdates: false,
    };
    expect(await subscribeFrame(true, params)).toEqual({ payloadVersion: 3, ...params, clientNonce: 'n-1' });
  });

  test('a clientNonce the caller sets is sent instead of the generated one', async () => {
    const frame = (await subscribeFrame(false, { query: 'q', clientNonce: 'mine' })) as Record<
      string,
      unknown
    >;
    expect(frame.clientNonce).toBe('mine');
  });

  // The issue part is word for word the issue table of contract.md 3.2 (streams) and 2.1 (search).
  const RAW_ISSUE = 'not available on raw: raw is delivered before tagging';
  test.each([
    ['stream', 'language', 'en', 'renamed to languages'],
    ['stream', 'excludeEmptyContent', true, 'renamed to hasContent'],
    ['stream', 'source', 'a.example.com', 'renamed to sources'],
    ...(['from', 'to', 'orderBy', 'order', 'limit', 'cursor'] as const).map(
      (k) => ['stream', k, 'x', 'not available on a stream'] as const,
    ),
    ...(['includeContent', 'includeEntities', 'includeEvents', 'extended'] as const).map(
      (k) => ['stream', k, true, 'use include with payloadVersion 3'] as const,
    ),
    ['stream', 'somethingElse', 1, 'unknown field'],
    ['stream', 'payloadVersion', 3, 'set by the SDK'],
    ['rawStream', 'language', 'en', 'renamed to languages'],
    ['rawStream', 'excludeEmptyContent', true, 'renamed to hasContent'],
    ['rawStream', 'limit', 10, 'not available on a stream'],
    ['rawStream', 'roles', ['subject'], RAW_ISSUE],
    ['rawStream', 'hasContent', true, RAW_ISSUE],
    ['rawStream', 'includeContent', true, 'unknown field'],
    ['rawStream', 'extended', true, 'unknown field'],
    ['rawStream', 'somethingElse', 1, 'unknown field'],
    ['rawStream', 'include', ['content', 'events'], 'raw delivers the skeleton only: content, events'],
    ['search', 'language', 'en', 'renamed to languages'],
    ['search', 'excludeEmptyContent', true, 'renamed to hasContent'],
    ['search', 'source', 'a.example.com', 'renamed to sources'],
    ['search', 'includeEvents', true, 'use include with payloadVersion 3'],
    ['search', 'payloadVersion', 3, 'unknown field'],
    ['search', 'eventType', ['earnings'], 'unknown field'],
  ] as const)('%s rejects %s locally: "%s"', async (method, key, value, issue) => {
    const client = new FinlightClient({ apiKey: KIT_API_KEY, wssUrl: ws.url, baseUrl: 'http://127.0.0.1:9' });
    const call = (): unknown =>
      method === 'search'
        ? client.articles.search({ [key]: value } as never)
        : (client[method] as (p: unknown) => unknown)({ [key]: value });
    let error: unknown;
    try {
      await call();
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(FinlightValidationError);
    expect((error as FinlightValidationError).param).toBe(key);
    if (issue === 'set by the SDK') {
      // Not a server issue: the SDK sets payloadVersion itself.
      expect((error as Error).message).toBe(
        'stream parameter "payloadVersion": set by the SDK; leave it out',
      );
    } else {
      expect((error as Error).message).toBe(`${method} parameter "${key}": ${issue}`);
    }
    expect(ws.dialCount).toBe(0);
  });

  test('languages must not be empty on a stream either (contract.md 6)', () => {
    const client = new FinlightClient({ apiKey: KIT_API_KEY, wssUrl: ws.url });
    expect(() => client.stream({ languages: [] })).toThrow(FinlightValidationError);
    expect(() => client.rawStream({ languages: [] })).toThrow(FinlightValidationError);
  });
});

describe('absent, false and [] reach the wire as the caller set them', () => {
  test('stream: hasContent false and empty lists are sent; unset filters are absent', async () => {
    const frame = await subscribeFrame(false, {
      query: 'q',
      hasContent: false,
      tickers: [],
      sources: [],
      roles: [],
      minRelevance: 0,
    });
    expect(frame).toEqual({
      payloadVersion: 3,
      query: 'q',
      hasContent: false,
      tickers: [],
      sources: [],
      roles: [],
      minRelevance: 0,
      clientNonce: 'n-1',
    });
  });

  test('rawStream: empty lists are sent; unset filters are absent', async () => {
    const frame = await subscribeFrame(true, { sources: [], excludeSourceTypes: [] });
    expect(frame).toEqual({ payloadVersion: 3, sources: [], excludeSourceTypes: [], clientNonce: 'n-1' });
  });

  test('no params: only payloadVersion and the nonce', async () => {
    expect(await subscribeFrame(false, {})).toEqual({ payloadVersion: 3, clientNonce: 'n-1' });
  });
});

describe('raw takes no enrichment filter and no include', () => {
  test.each([
    ['roles', ['subject']],
    ['minRelevance', 0.5],
    ['eventTypes', ['earnings']],
    ['minImportance', 'high'],
    ['tickers', ['XMPL']],
    ['hasContent', true],
    ['optInSources', ['b.example.com']],
    ['include', ['content']],
    ['include', []],
  ] as const)('rawStream({ %s }) fails locally before any dial', (key, value) => {
    const client = new FinlightClient({ apiKey: KIT_API_KEY, wssUrl: ws.url });
    let error: unknown;
    try {
      client.rawStream({ [key]: value } as never);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(FinlightValidationError);
    expect((error as FinlightValidationError).param).toBe(key);
    expect((error as Error).message).toMatch(
      key === 'include'
        ? /raw delivers the skeleton only/
        : /not available on raw: raw is delivered before tagging$/,
    );
    expect(ws.dialCount).toBe(0);
  });

  test.each([undefined, null])('rawStream({ include: %s }) means not set', async (include) => {
    expect(await subscribeFrame(true, { include } as never)).toEqual({
      payloadVersion: 3,
      clientNonce: 'n-1',
    });
  });
});

const ARTICLE = loadFixture('fixtures/decode/full-article.json').wire;
const RAW_ARTICLE = loadFixture('fixtures/decode/raw-skeleton.json').wire;
const admitted = {
  event: 'connection.admitted',
  payloadVersion: 3,
  data: { leaseId: 'l', serverNow: 1763932800123, clientNonce: 'c' },
};
function created(eventId: string, data: Record<string, unknown> = ARTICLE): Record<string, unknown> {
  return {
    eventId,
    event: 'article.created',
    occurredAt: '2026-11-23T21:00:30.000Z',
    payloadVersion: 3,
    data,
  };
}

describe('frame metadata', () => {
  test('article items carry eventId, occurredAt, payloadVersion and changedFields from the frame', async () => {
    const probe = new StreamProbe(ws, { raw: false, params: {} }).start();
    try {
      const dial = await ws.nextDial();
      await dial.conn!.next();
      dial.conn!.send(admitted);
      dial.conn!.send(created('evt_a'));
      dial.conn!.send({
        eventId: 'evt_b',
        event: 'article.updated',
        occurredAt: '2026-11-23T21:03:59.000Z',
        payloadVersion: 3,
        changedFields: ['title', 'content'],
        futureKey: { ignored: true },
        data: ARTICLE,
      });
      await waitFor(() => probe.items.length === 2, 'two items');
      const [a, b] = probe.items;
      expect(a).toMatchObject({
        kind: 'created',
        event: 'article.created',
        eventId: 'evt_a',
        occurredAt: '2026-11-23T21:00:30.000Z',
        payloadVersion: 3,
      });
      expect('changedFields' in a).toBe(false);
      expect(b).toMatchObject({
        kind: 'updated',
        eventId: 'evt_b',
        occurredAt: '2026-11-23T21:03:59.000Z',
        payloadVersion: 3,
        changedFields: ['title', 'content'],
      });
      expect(b.data?.id).toBe(ARTICLE.id);
    } finally {
      await probe.stop();
    }
  });

  test('a frame without eventId is still delivered (fail-soft), without the missing keys', async () => {
    const probe = new StreamProbe(ws, { raw: false, params: {} }).start();
    try {
      const dial = await ws.nextDial();
      await dial.conn!.next();
      dial.conn!.send({ event: 'article.created', payloadVersion: 3, data: ARTICLE });
      dial.conn!.send({ event: 'article.created', payloadVersion: 3, data: ARTICLE });
      await waitFor(() => probe.items.length === 2, 'both items');
      expect('eventId' in probe.items[0]).toBe(false);
      expect('occurredAt' in probe.items[0]).toBe(false);
      expect(probe.items[0].payloadVersion).toBe(3);
    } finally {
      await probe.stop();
    }
  });
});

describe('the dedupe cache survives a reconnect', () => {
  test.each([false, true])(
    'raw=%s: a replay after the reconnect is dropped; a new eventId for the same article comes through',
    async (raw) => {
      const data = raw ? RAW_ARTICLE : ARTICLE;
      const probe = new StreamProbe(ws, { raw, params: {} }).start();
      try {
        const first = await ws.nextDial();
        await first.conn!.next();
        first.conn!.send(admitted);
        first.conn!.send(created('evt_1', data));
        await waitFor(() => probe.items.length === 1, 'first item');
        first.conn!.ws.close(1001); // abnormal for the stream: reconnect with backoff
        await waitFor(() => probe.scheduled.length === 1, 'reconnect');
        expect(probe.scheduled[0].reason).toBe('closed');
        await probe.advance(probe.scheduled[0].delayMs);
        const second = await ws.nextDial();
        await second.conn!.next();
        second.conn!.send(admitted);
        second.conn!.send(created('evt_1', data)); // replayed
        await waitFor(() => probe.duplicates.length === 1, 'replay dropped');
        second.conn!.send({
          eventId: 'evt_2',
          event: 'article.updated',
          occurredAt: '2026-11-23T21:05:00.000Z',
          payloadVersion: 3,
          changedFields: ['title'],
          data,
        });
        await waitFor(() => probe.items.length === 2, 'the update');
        expect(probe.items.map((i) => [i.kind, i.eventId])).toEqual([
          ['created', 'evt_1'],
          ['updated', 'evt_2'],
        ]);
        expect(probe.duplicates).toEqual(['evt_1']);
      } finally {
        await probe.stop();
      }
    },
  );
});

describe('parallel streams of one client share no cache', () => {
  test('the same eventId arrives on both streams', async () => {
    const client = new FinlightClient({ apiKey: KIT_API_KEY, wssUrl: ws.url });
    const a = client.stream({ include: ['companies'] });
    const b = client.stream({ include: ['events'] });
    const got: Array<[string, string | undefined]> = [];
    const pump = (name: string, s: typeof a): Promise<void> =>
      (async () => {
        for await (const item of s) got.push([name, item.eventId]);
      })().catch(() => undefined);
    const pumps = [pump('a', a), pump('b', b)];
    try {
      const d1 = await ws.nextDial();
      const d2 = await ws.nextDial();
      await d1.conn!.next();
      await d2.conn!.next();
      for (const d of [d1, d2]) {
        d.conn!.send(admitted);
        d.conn!.send(created('evt_same'));
      }
      await waitFor(() => got.length === 2, 'one item per stream');
      expect(got.map(([n]) => n).sort()).toEqual(['a', 'b']);
      expect(got.every(([, id]) => id === 'evt_same')).toBe(true);
    } finally {
      await Promise.all([a.close(), b.close()]);
      await Promise.all(pumps);
    }
  });
});

describe('the dedupe cache is bounded', () => {
  test('DEDUPE_CACHE_SIZE is 10000 and the default', () => {
    expect(DEDUPE_CACHE_SIZE).toBe(10_000);
    expect(DEFAULTS.dedupeCacheSize).toBe(10_000);
  });

  test('after 10001 distinct eventIds the oldest is forgotten, the rest are still known', async () => {
    const probe = new StreamProbe(ws, { raw: false, params: {} }).start();
    try {
      const dial = await ws.nextDial();
      await dial.conn!.next();
      const small = {
        id: 'a',
        link: 'https://x.example.com/a',
        title: 't',
        source: { domain: 'x.example.com' },
      };
      for (let i = 1; i <= DEDUPE_CACHE_SIZE + 1; i++) dial.conn!.send(created(`evt_${i}`, small));
      await waitFor(() => probe.items.length === DEDUPE_CACHE_SIZE + 1, 'every distinct id', 60_000);
      dial.conn!.send(created('evt_2', small)); // still cached: dropped
      dial.conn!.send(created(`evt_${DEDUPE_CACHE_SIZE + 1}`, small)); // newest: dropped
      dial.conn!.send(created('evt_1', small)); // evicted first: delivered again
      await waitFor(() => probe.items.length === DEDUPE_CACHE_SIZE + 2, 'the forgotten id', 10_000);
      expect(probe.items.at(-1)!.eventId).toBe('evt_1');
      expect(probe.duplicates).toEqual(['evt_2', `evt_${DEDUPE_CACHE_SIZE + 1}`]);
    } finally {
      await probe.stop();
    }
  }, 90_000);

  test('a larger dedupeCacheSize is capped at DEDUPE_CACHE_SIZE', () => {
    expect(resolveConfig({ apiKey: KIT_API_KEY, dedupeCacheSize: 50_000 }).config.dedupeCacheSize).toBe(
      DEDUPE_CACHE_SIZE,
    );
    expect(resolveConfig({ apiKey: KIT_API_KEY, dedupeCacheSize: 500 }).config.dedupeCacheSize).toBe(500);
  });

  test('capping a larger dedupeCacheSize logs one warning; a value within the limit logs none', () => {
    const warnings: string[] = [];
    const logger = { warn: (m: string) => warnings.push(m) };
    resolveConfig({ apiKey: KIT_API_KEY, dedupeCacheSize: 50_000, logger });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/dedupeCacheSize 50000.*10000/);
    resolveConfig({ apiKey: KIT_API_KEY, dedupeCacheSize: 10_000, logger });
    resolveConfig({ apiKey: KIT_API_KEY, dedupeCacheSize: 0, logger });
    expect(warnings).toHaveLength(1);
  });
});

describe('VALIDATION_FAILED details (contract.md 3.2)', () => {
  test('errors[].issue is the issue text of the detail; constraints stay as sent', async () => {
    const probe = new StreamProbe(ws, { raw: false, params: {} }).start();
    try {
      const dial = await ws.nextDial();
      await dial.conn!.next();
      dial.conn!.send({
        event: 'connection.error',
        payloadVersion: 3,
        data: {
          code: 'VALIDATION_FAILED',
          message: 'Invalid subscription message',
          details: [
            {
              field: 'sources',
              issue: 'cannot be combined with optInSources',
              constraints: { sources: 'x' },
            },
          ],
        },
      });
      await waitFor(() => probe.done, 'terminal');
      const err = probe.terminal as { errors: unknown[] };
      expect(err.errors).toEqual([
        { field: 'sources', issue: 'cannot be combined with optInSources', constraints: { sources: 'x' } },
      ]);
    } finally {
      await probe.stop();
    }
  });
});
