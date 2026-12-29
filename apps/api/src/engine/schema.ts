import {
  ADDON_RESOURCES, ATTRIBUTES, compilePattern, DEDUPE_KEYS, defaultConfig, LIMIT_KEYS, MAX_PATTERN, MAX_TEMPLATE, SERVICE_IDS, SORT_KEYS,
  type EngineConfig, type ListRule, type MediaType,
} from '@sofiflix/shared';
import { z } from 'zod';
import { AppError } from '../lib/errors';

/* What a configuration may contain. Strict, because it is also what an import is checked against. */
const word = (max: number) => z.string().trim().min(1).max(max);
const id = z.string().regex(/^[\w:.-]{1,80}$/);
const listRule = (item: z.ZodType<string>, max = 60) => {
  const list = z.array(item).max(max).transform((values) => [...new Set(values)]);
  return z.object({ require: list, exclude: list, prefer: list, keep: list }).strict() satisfies z.ZodType<ListRule>;
};
const pattern = z.string().min(1).max(MAX_PATTERN).superRefine((value, context) => {
  const result = compilePattern(value);
  if ('problem' in result) context.addIssue({ code: 'custom', message: `The pattern “${value.slice(0, 40)}” cannot be used. ${result.problem}` });
});
const amount = z.number().nonnegative().max(1e15).nullable();
const range = z.object({ min: amount, max: amount }).strict().refine(({ min, max }) => min === null || max === null || min <= max, 'The smallest size is larger than the largest.');
/** The same check for each of a fixed set of keys. */
const each = <K extends string, S extends z.ZodType>(keys: readonly K[], schema: S) => z.object(Object.fromEntries(keys.map((key) => [key, schema])) as unknown as Record<K, S>).strict();
const mediaTypes = z.enum(['movie', 'tv'] satisfies MediaType[]);
const limit = z.number().int().min(1).max(500).nullable();

export const filtersSchema = z.object({
  attributes: each(ATTRIBUTES, listRule(word(80))),
  keywords: listRule(word(80), 200), patterns: listRule(pattern, 40),
  size: z.object({ movie: range, tv: range }).strict(),
  minSeeders: z.number().int().min(0).max(100_000).nullable(), hideUnplayable: z.boolean(), minScore: z.number().min(-1e6).max(1e6).nullable(),
  limits: each(LIMIT_KEYS, limit),
}).strict();

const sortRules = z.array(z.object({ key: z.enum(SORT_KEYS), reverse: z.boolean() }).strict()).max(SORT_KEYS.length)
  .refine((rules) => new Set(rules.map((rule) => rule.key)).size === rules.length, 'The same rule is listed twice.');
export const sortingSchema = z.object({
  rules: sortRules, movie: sortRules.nullable(), tv: sortRules.nullable(),
  scores: z.array(z.object({
    id, label: z.string().trim().max(60), kind: z.enum(['attribute', 'keyword', 'pattern']), attribute: z.enum(ATTRIBUTES).nullable(), value: word(MAX_PATTERN), points: z.number().min(-1e6).max(1e6),
  }).strict().superRefine((rule, context) => {
    if (rule.kind === 'attribute' && !rule.attribute) context.addIssue({ code: 'custom', message: 'Choose what the points are for.' });
    const result = rule.kind === 'pattern' ? compilePattern(rule.value) : null;
    if (result && 'problem' in result) context.addIssue({ code: 'custom', message: `The pattern “${rule.value.slice(0, 40)}” cannot be used. ${result.problem}` });
  })).max(100),
}).strict();

export const dedupeSchema = z.object({
  enabled: z.boolean(), by: z.array(z.enum(DEDUPE_KEYS)).max(DEDUPE_KEYS.length), sizeTolerance: z.number().min(0).max(50),
  keep: z.enum(['one', 'per-service', 'per-addon']), prefer: z.enum(['service', 'addon', 'sorting']), dropUncached: z.boolean(), exempt: z.array(id).max(60),
}).strict();

export const formatSchema = z.object({
  template: id,
  custom: z.array(z.object({ id, name: word(60), title: z.string().max(MAX_TEMPLATE), body: z.string().max(MAX_TEMPLATE) }).strict()).max(20),
  replacements: z.array(z.object({ find: z.string().min(1).max(100), replace: z.string().max(100) }).strict()).max(40),
}).strict();

const servicesSchema = z.array(z.object({ id: z.enum(SERVICE_IDS), enabled: z.boolean() }).strict()).max(SERVICE_IDS.length);
const addonsSchema = z.array(z.object({
  id, enabled: z.boolean(), name: word(60).nullable(), timeoutMs: z.number().int().min(2000).max(60_000).nullable(), resources: z.array(z.enum(ADDON_RESOURCES)).nullable(),
  types: z.array(mediaTypes).nullable(), pin: z.enum(['top', 'bottom']).nullable(), passthrough: z.boolean(), ownText: z.boolean(),
}).strict()).max(40).refine((addons) => new Set(addons.map((addon) => addon.id)).size === addons.length, 'The same add-on is listed twice.');
const directoriesSchema = z.array(z.object({ id, name: word(60), url: z.url().max(2000), enabled: z.boolean() }).strict()).max(20);

export const configSchema = z.object({
  version: z.literal(1), services: servicesSchema, addons: addonsSchema, directories: directoriesSchema, timeoutMs: z.number().int().min(2000).max(60_000),
  filters: filtersSchema, sorting: sortingSchema, dedupe: dedupeSchema, format: formatSchema,
}).strict() satisfies z.ZodType<EngineConfig>;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** Adds what an older configuration did not have yet, and drops what no longer exists. */
function fill<T>(defaults: T, stored: unknown): T {
  if (!isObject(defaults)) return (stored === undefined ? defaults : stored) as T;
  if (!isObject(stored)) return defaults;
  return Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, isObject(value) ? fill(value, stored[key]) : stored[key] === undefined ? value : stored[key]])) as T;
}

/** Reads a stored configuration. A section that no longer makes sense goes back to its default, and the rest stays. */
export function readConfig(json: string): EngineConfig {
  let stored: unknown;
  try { stored = JSON.parse(json); } catch { stored = {}; }
  const defaults = defaultConfig();
  const filled = fill(defaults, stored);
  const whole = configSchema.safeParse(filled);
  if (whole.success) return withAllServices(whole.data);
  const part = <K extends keyof EngineConfig>(key: K): EngineConfig[K] => {
    const parsed = configSchema.shape[key].safeParse(filled[key]);
    return parsed.success ? parsed.data as EngineConfig[K] : defaults[key];
  };
  return withAllServices({
    version: 1, services: part('services'), addons: part('addons'), directories: part('directories'), timeoutMs: part('timeoutMs'), filters: part('filters'), sorting: part('sorting'), dedupe: part('dedupe'), format: part('format'),
  });
}

/** For imports. Unlike `readConfig`, it says what is wrong instead of quietly using a default. */
export function parseConfig(value: unknown): EngineConfig {
  const parsed = configSchema.safeParse(fill(defaultConfig(), value));
  if (parsed.success) return withAllServices(parsed.data);
  const [issue] = parsed.error.issues;
  throw new AppError('invalid_input', `This configuration cannot be used. ${issue?.path.join('.') ?? ''}: ${issue?.message ?? 'unknown problem'}`);
}

/** Services added to Sofiflix later join at the end. */
const withAllServices = (config: EngineConfig): EngineConfig => {
  const missing = SERVICE_IDS.filter((service) => !config.services.some((entry) => entry.id === service));
  return missing.length ? { ...config, services: [...config.services, ...missing.map((service) => ({ id: service, enabled: true }))] } : config;
};

/** One or more whole sections. This is how the dashboard saves. */
export const sectionsSchema = z.object({
  services: servicesSchema, addons: addonsSchema, directories: directoriesSchema, timeoutMs: configSchema.shape.timeoutMs, filters: filtersSchema, sorting: sortingSchema, dedupe: dedupeSchema, format: formatSchema,
}).partial().strict();
