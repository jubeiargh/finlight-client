import { FinlightValidationError } from './errors';
import { isObject } from './internal/json';
import type {
  CompanyRole,
  EventDirection,
  EventType,
  Importance,
  IncludeBlock,
  OrderBy,
  SortOrder,
  SourceType,
} from './vocab';
import { PAYLOAD_VERSION } from './vocab';

/*
 * Request rules:
 * - Only keys the caller set are sent. No defaults are injected (no `languages: ['en']`,
 *   no `to = now`, no `limit`). An empty search sends exactly `{}`.
 * - Unknown keys are rejected before any network call (the server would drop them
 *   silently and still charge the call). Values of vocabularies are not checked here.
 * - `undefined` means "not set". `null` is rejected: leave the key out instead. The one exception
 *   is `include` on a raw stream, where `null` also means not set (raw takes no include at all).
 */

type List<T> = readonly T[];

/** A timestamp: a `Date` (sent as UTC ISO 8601 with milliseconds) or a string (sent unchanged). */
export type DateInput = Date | string;

/**
 * The article filters, in kit order (contract.md 2.2). Search, stream and webhook criteria share
 * them with the same names, types and rules. This list is the one place a filter is added.
 */
export const ARTICLE_FILTER_KEYS = [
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
] as const;

/** The filters the raw stream takes (contract.md 3.2): raw is delivered before tagging. */
export const RAW_FILTER_KEYS = [
  'query',
  'sources',
  'excludeSources',
  'sourceTypes',
  'excludeSourceTypes',
  'languages',
] as const satisfies ReadonlyArray<ArticleFilterKey>;

export type ArticleFilterKey = (typeof ARTICLE_FILTER_KEYS)[number];
export type RawFilterKey = (typeof RAW_FILTER_KEYS)[number];

/** The article filters of every channel: `articles.search`, `stream` and (as a subset) `rawStream`. */
export interface ArticleFilters {
  /** Query language, e.g. `ticker:AAPL AND eventType:earnings`. */
  query?: string;
  /** Restrict to these source domains. Cannot be combined with `optInSources`. */
  sources?: List<string>;
  /**
   * Add non-default sources to the default pool. On a stream it shapes the initial push only;
   * live delivery does not honor it yet.
   */
  optInSources?: List<string>;
  excludeSources?: List<string>;
  /**
   * Keep only articles whose source has one of these types. Articles of unclassified
   * sources never match. Filters inside the source pool; never adds a source.
   */
  sourceTypes?: List<SourceType>;
  /** Drop articles whose source has one of these types. Unclassified sources are kept. */
  excludeSourceTypes?: List<SourceType>;
  /** ISO 639-1 codes. The server default is `['en']`. Must not be empty. */
  languages?: List<string>;
  tickers?: List<string>;
  /** The story's geographic focus (ISO alpha-2). */
  countries?: List<string>;
  categories?: List<string>;
  /** `true` keeps only articles with scraped content. `false` is sent as set. */
  hasContent?: boolean;
  roles?: List<CompanyRole>;
  /** 0 to 1. */
  minRelevance?: number;
  sectors?: List<string>;
  /** Where the company is domiciled (ISO alpha-2). */
  companyCountries?: List<string>;
  /** Primary-listing MICs. */
  exchanges?: List<string>;
  eventTypes?: List<EventType>;
  eventDirections?: List<EventDirection>;
  minImportance?: Importance;
}

/** The raw subset of the filters (`client.rawStream`). */
export type RawFilters = Pick<ArticleFilters, RawFilterKey>;

/** Keys of `articles.search` on top of the filters. */
export interface SearchChannel {
  /** Lower bound on the `orderBy` timestamp. */
  from?: DateInput;
  /** Upper bound on the `orderBy` timestamp. */
  to?: DateInput;
  orderBy?: OrderBy;
  order?: SortOrder;
  /** Page size, 1 to 100. The server default is 20. */
  limit?: number;
  /** `pagination.nextCursor` of the previous page. */
  cursor?: string;
  /** Extra blocks: `content`, `companies`, `events` (at most 3). */
  include?: List<IncludeBlock>;
}

/** Parameters of `articles.search`: the filters plus the search keys. */
export interface SearchParams extends ArticleFilters, SearchChannel {}

/** Subscribe parameters of the enriched stream (`client.stream`): the filters plus the stream keys. */
export interface StreamParams extends ArticleFilters {
  /** Extra blocks: `content`, `companies`, `events` (at most 3). */
  include?: List<IncludeBlock>;
  /** Without it the server never sends `article.updated`. */
  includeUpdates?: boolean;
  /** Echoed in `connection.admitted`. By default the SDK sets a new one per connection. */
  clientNonce?: string;
}

/** Subscribe parameters of the raw stream (`client.rawStream`): the raw filters, no `include`. */
export interface RawStreamParams extends RawFilters {
  /** Without it the server never sends `article.updated`. */
  includeUpdates?: boolean;
  /** Echoed in `connection.admitted`. By default the SDK sets a new one per connection. */
  clientNonce?: string;
}

export interface CompanySearchParams {
  /** Ticker, name, alias, ISIN, `XNAS:AMD` or vendor notations. At most 200 characters. */
  q: string;
  /** MIC or alias that narrows the hits. At most 32 characters. */
  mic?: string;
}

type Kind = 'string' | 'strings' | 'boolean' | 'number' | 'integer' | 'date' | 'include';

// Compile-time check: the list and the interface name exactly the same filters.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const FILTERS_MATCH: Same<ArticleFilterKey, keyof ArticleFilters> = true;
void FILTERS_MATCH;

/** How each filter is checked and converted. */
const FILTER_KINDS: Record<ArticleFilterKey, Kind> = {
  query: 'string',
  sources: 'strings',
  optInSources: 'strings',
  excludeSources: 'strings',
  sourceTypes: 'strings',
  excludeSourceTypes: 'strings',
  languages: 'strings',
  tickers: 'strings',
  countries: 'strings',
  categories: 'strings',
  hasContent: 'boolean',
  roles: 'strings',
  minRelevance: 'number',
  sectors: 'strings',
  companyCountries: 'strings',
  exchanges: 'strings',
  eventTypes: 'strings',
  eventDirections: 'strings',
  minImportance: 'string',
};

function filterTable<K extends ArticleFilterKey>(keys: readonly K[]): Record<K, Kind> {
  return Object.fromEntries(keys.map((k) => [k, FILTER_KINDS[k]])) as Record<K, Kind>;
}

// The key tables: one filter list plus the channel keys. Every other key is rejected locally.
const SEARCH_KEYS: Record<keyof SearchParams, Kind> = {
  ...filterTable(ARTICLE_FILTER_KEYS),
  from: 'date',
  to: 'date',
  orderBy: 'string',
  order: 'string',
  limit: 'integer',
  cursor: 'string',
  include: 'include',
};

const STREAM_KEYS: Record<keyof StreamParams, Kind> = {
  ...filterTable(ARTICLE_FILTER_KEYS),
  include: 'include',
  includeUpdates: 'boolean',
  clientNonce: 'string',
};

const RAW_STREAM_KEYS: Record<keyof RawStreamParams, Kind> = {
  ...filterTable(RAW_FILTER_KEYS),
  includeUpdates: 'boolean',
  clientNonce: 'string',
};

/*
 * Local key errors use the issue texts of contract.md 3.2 (streams) and 2.1 (search) word for word.
 * The error message is `<method> parameter "<key>": <issue>`.
 */

/** v2 names the server rejects (no aliases). */
const RENAMED: Record<string, string> = {
  language: 'renamed to languages',
  excludeEmptyContent: 'renamed to hasContent',
  source: 'renamed to sources',
};

/** v2 switches: on search and the enriched stream they point to `include`; on raw they are unknown. */
const V2_SWITCHES: ReadonlySet<string> = new Set([
  'includeContent',
  'includeEntities',
  'includeEvents',
  'extended',
]);

/** Search keys that do not exist on a stream. */
const SEARCH_ONLY: ReadonlySet<string> = new Set(['from', 'to', 'orderBy', 'order', 'limit', 'cursor']);

const ISSUE_USE_INCLUDE = 'use include with payloadVersion 3';
const ISSUE_NOT_ON_STREAM = 'not available on a stream';
const ISSUE_NOT_ON_RAW = 'not available on raw: raw is delivered before tagging';
const ISSUE_UNKNOWN = 'unknown field';

function fail(message: string, param: string | null = null): never {
  throw new FinlightValidationError(message, param);
}

export function assertParamsObject(params: unknown, what: string): Record<string, unknown> {
  if (params === undefined) return {};
  if (!isObject(params)) fail(`${what} must be an object`);
  return params as Record<string, unknown>;
}

type Channel = 'search' | 'stream' | 'rawStream';

function keyIssue(key: string, what: Channel): string {
  if (Object.prototype.hasOwnProperty.call(RENAMED, key)) return RENAMED[key];
  if (what === 'search') return V2_SWITCHES.has(key) ? ISSUE_USE_INCLUDE : ISSUE_UNKNOWN;
  if (SEARCH_ONLY.has(key)) return ISSUE_NOT_ON_STREAM;
  // Not a server issue: payloadVersion is a valid subscribe key, but the SDK sets it.
  if (key === 'payloadVersion') return 'set by the SDK; leave it out';
  if (what === 'stream') return V2_SWITCHES.has(key) ? ISSUE_USE_INCLUDE : ISSUE_UNKNOWN;
  return (ARTICLE_FILTER_KEYS as readonly string[]).includes(key) ? ISSUE_NOT_ON_RAW : ISSUE_UNKNOWN;
}

function checkKeys(
  params: Record<string, unknown>,
  allowed: Record<string, Kind>,
  what: Channel | 'companies.search',
): void {
  for (const key of Object.keys(params)) {
    if (Object.prototype.hasOwnProperty.call(allowed, key)) continue;
    // Lookups know no channel issues: a foreign key is an unknown field, as on REST (contract.md 2.1).
    const issue = what === 'companies.search' ? ISSUE_UNKNOWN : keyIssue(key, what);
    fail(`${what} parameter "${key}": ${issue}`, key);
  }
}

function formatDate(key: string, value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) fail(`${key} is an invalid Date`, key);
    return value.toISOString();
  }
  return fail(`${key} must be a Date or a string`, key);
}

function convert(key: string, kind: Kind, value: unknown): unknown {
  if (value === null) fail(`${key} must not be null; leave it out instead`, key);
  switch (kind) {
    case 'string':
      if (typeof value !== 'string') fail(`${key} must be a string`, key);
      return value;
    case 'boolean':
      if (typeof value !== 'boolean') fail(`${key} must be a boolean`, key);
      return value;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${key} must be a finite number`, key);
      return value;
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) fail(`${key} must be an integer`, key);
      return value;
    case 'date':
      return formatDate(key, value);
    case 'strings':
    case 'include':
      if (!Array.isArray(value)) fail(`${key} must be an array of strings`, key);
      for (const item of value as unknown[]) {
        if (typeof item !== 'string') fail(`${key} must be an array of strings`, key);
      }
      return [...(value as string[])];
  }
}

function build(
  params: Record<string, unknown>,
  allowed: Record<string, Kind>,
  what: Channel,
): Record<string, unknown> {
  checkKeys(params, allowed, what);
  const out: Record<string, unknown> = {};
  // Built from the fixed key list, never by copying the caller's object.
  for (const [key, kind] of Object.entries(allowed)) {
    const value = params[key];
    if (value === undefined) continue;
    const converted = convert(key, kind, value);
    if (kind === 'include') {
      const blocks = converted as string[];
      if (blocks.length > 3) fail('include takes at most 3 values', key);
      if (blocks.length === 0) continue;
    }
    out[key] = converted;
  }
  return out;
}

function checkLanguages(body: Record<string, unknown>): void {
  if (body.languages !== undefined && (body.languages as string[]).length === 0) {
    fail('languages must not be empty; leave it out for the server default', 'languages');
  }
}

function checkMinRelevance(body: Record<string, unknown>): void {
  if (body.minRelevance !== undefined) {
    const v = body.minRelevance as number;
    if (v < 0 || v > 1) fail('minRelevance must be between 0 and 1', 'minRelevance');
  }
}

/** Validates search params and returns the JSON body. */
export function buildSearchBody(input: unknown): Record<string, unknown> {
  const params = assertParamsObject(input, 'search');
  const body = build(params, SEARCH_KEYS, 'search');
  if (body.limit !== undefined) {
    const limit = body.limit as number;
    if (limit < 1 || limit > 100) fail('limit must be between 1 and 100', 'limit');
  }
  checkLanguages(body);
  checkMinRelevance(body);
  if (body.cursor !== undefined && (body.cursor as string).length === 0) {
    fail('cursor must not be empty', 'cursor');
  }
  return body;
}

/**
 * Validates stream params and returns the subscribe frame. `clientNonce` is in it only when the
 * caller set one; otherwise the stream adds its own per connection.
 */
export function buildSubscribe(input: unknown, raw: boolean): Record<string, unknown> {
  let params = assertParamsObject(input, raw ? 'rawStream' : 'stream');
  if (raw && Object.prototype.hasOwnProperty.call(params, 'include')) {
    if (params.include !== undefined && params.include !== null) {
      // contract.md 3.2: "raw delivers the skeleton only: <values>". Locally `[]` fails too: send no include.
      const values = Array.isArray(params.include) ? params.include.filter((v) => typeof v === 'string') : [];
      const suffix = values.length > 0 ? `: ${values.join(', ')}` : '';
      fail(`rawStream parameter "include": raw delivers the skeleton only${suffix}`, 'include');
    }
    // undefined or null: not set.
    const { include: _notSet, ...rest } = params;
    params = rest;
  }
  const fields = build(params, raw ? RAW_STREAM_KEYS : STREAM_KEYS, raw ? 'rawStream' : 'stream');
  checkLanguages(fields);
  checkMinRelevance(fields);
  if (fields.clientNonce !== undefined && (fields.clientNonce as string).length === 0) {
    fail('clientNonce must not be empty', 'clientNonce');
  }
  return { payloadVersion: PAYLOAD_VERSION, ...fields };
}

/** Validates an `include` option for GET lookups. */
export function checkInclude(include: unknown): string[] {
  if (include === undefined) return [];
  const list = convert('include', 'include', include) as string[];
  if (list.length > 3) fail('include takes at most 3 values', 'include');
  return list;
}

export function checkNonEmptyString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.length === 0) fail(`${name} must be a non-empty string`, name);
  return value;
}

export function checkCompanySearch(input: unknown): CompanySearchParams {
  const params = assertParamsObject(input, 'companies.search');
  checkKeys(params, { q: 'string', mic: 'string' }, 'companies.search');
  const q = params.q;
  // The server trims q: empty or only whitespace is "neither q nor ids", a 400 that costs a credit.
  if (typeof q !== 'string' || q.trim().length === 0) {
    fail('q must be a non-empty string, not only whitespace', 'q');
  }
  if (q.length > 200) fail('q must be at most 200 characters', 'q');
  const out: CompanySearchParams = { q };
  if (params.mic !== undefined) {
    if (typeof params.mic !== 'string' || params.mic.length === 0)
      fail('mic must be a non-empty string', 'mic');
    if (params.mic.length > 32) fail('mic must be at most 32 characters', 'mic');
    out.mic = params.mic;
  }
  return out;
}

export function checkCompanyId(value: unknown, name = 'companyId'): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    fail(`${name} must be an integer of at least 1`, name);
  }
  return value;
}

export function checkCompanyIds(value: unknown): number[] {
  if (!Array.isArray(value)) fail('ids must be an array of integers', 'ids');
  const ids = value as unknown[];
  if (ids.length < 1 || ids.length > 10) fail('ids takes 1 to 10 values', 'ids');
  return ids.map((id) => checkCompanyId(id, 'ids'));
}

/** Checks option objects (`{ signal, include, ... }`) for unknown keys. */
export function checkOptions(
  input: unknown,
  allowed: readonly string[],
  what: string,
): Record<string, unknown> {
  if (input === undefined) return {};
  if (!isObject(input)) fail(`${what} options must be an object`);
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) fail(`unknown ${what} option "${key}"`, key);
  }
  const signal = input.signal;
  const looksLikeSignal =
    isObject(signal) && typeof signal.aborted === 'boolean' && typeof signal.addEventListener === 'function';
  if (signal !== undefined && !looksLikeSignal) fail('signal must be an AbortSignal', 'signal');
  return input;
}

/** Encodes query pairs. Arrays are comma-joined into one parameter (never `key[]=`). */
export function encodeQuery(pairs: Array<[string, string]>): string {
  return pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
}
