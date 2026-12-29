import type { Context } from 'hono';
import { z } from 'zod';
import { AppError } from './errors';

function check<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const where = issue?.path.join('.');
  throw new AppError('invalid_input', where ? `${where}: ${issue?.message}` : issue?.message ?? 'Invalid input.');
}

export const query = <S extends z.ZodType>(c: Context, schema: S): z.output<S> => check(schema, c.req.query());
export const params = <S extends z.ZodType>(c: Context, schema: S): z.output<S> => check(schema, c.req.param());

export async function body<S extends z.ZodType>(c: Context, schema: S, maxLength = 64_000): Promise<z.output<S>> {
  const tooLarge = () => new AppError('invalid_input', 'That request is too large.');
  if (Number(c.req.header('content-length') ?? 0) > maxLength) throw tooLarge();
  const text = await c.req.text();
  if (text.length > maxLength) throw tooLarge();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new AppError('invalid_input', 'The request body must be JSON.');
  }
  return check(schema, value);
}

export const mediaType = z.enum(['movie', 'tv']);
export const tmdbId = z.coerce.number().int().positive().max(100_000_000);
export const seasonNumber = z.coerce.number().int().min(0).max(1000);
export const episodeNumber = z.coerce.number().int().min(0).max(5000);
export const page = z.coerce.number().int().min(1).max(500).default(1);
