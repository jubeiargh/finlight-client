// Type test: compiles against the published declarations (dist/*.d.ts) with the oldest supported
// TypeScript (5.0) and the current one. Not run, only type-checked.
import {
  DEDUPE_CACHE_SIZE,
  FinlightClient,
  Webhooks,
  WrongPayloadVersion,
  contentPresent,
  isFinlightApiError,
  toDate,
  type Article,
  type ArticleFilters,
  type RawStreamParams,
  type StreamParams,
  type EventType,
  type SearchParams,
  type StreamEvent,
} from 'finlight-client';

declare const article: Article;
const client = new FinlightClient({ apiKey: 'k', retryOnBurst: 'off' });
const params: SearchParams = {
  eventTypes: ['earnings', 'a-future-type'],
  include: ['events'],
  from: new Date(),
};
const known: EventType = 'mna';
const open: EventType = 'whatever';
void client.articles.search(params);
if (contentPresent(article)) {
  const text: string | null = article.content;
  void text;
}
// @ts-expect-error content may be absent: it is optional without the guard
const unchecked: string | null = article.content;
const when: Date | null = toDate(article.publishedAt);
void client.rawStream({ sourceTypes: ['newswire', 'a-future-type'], excludeSourceTypes: ['blog'] });
// One filter type for search and stream; raw takes the subset only.
const filters: ArticleFilters = { languages: ['en', 'de'], hasContent: false, roles: ['subject'] };
const streamParams: StreamParams = { ...filters, include: ['events'], includeUpdates: true };
const rawParams: RawStreamParams = { languages: ['en'], sources: [] };
void client.stream(streamParams);
void client.rawStream(rawParams);
// @ts-expect-error raw is delivered before tagging: no enrichment filter
void client.rawStream({ roles: ['subject'] });
// @ts-expect-error raw has no include
void client.rawStream({ include: ['content'] });
// @ts-expect-error renamed to languages (no alias)
void client.stream({ language: 'en' });
async function consume(): Promise<void> {
  for await (const ev of client.stream({ include: ['companies'], sourceTypes: ['newswire'] })) {
    const item: StreamEvent = ev;
    if (item.kind === 'created' || item.kind === 'updated') void item.data?.id;
    const eventId: string | undefined = item.eventId;
    const changed: readonly string[] | undefined = item.changedFields;
    void eventId;
    void changed;
  }
}
const result = Webhooks.constructEvent('{}', { 'x-webhook-signature': 's' }, 'secret');
if (result instanceof WrongPayloadVersion) void result.link;
else void result.eventId;
try {
  void 0;
} catch (err) {
  if (isFinlightApiError(err)) void err.apiKind;
}
void known;
void open;
void unchecked;
void when;
void consume;
const cacheSize: number = DEDUPE_CACHE_SIZE;
void cacheSize;
