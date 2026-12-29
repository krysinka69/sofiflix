import { AppError } from './errors';

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.intranet', '.lan', '.home', '.corp', '.home.arpa', '.test', '.invalid', '.example', '.onion'];

export function parseHostList(value: string | undefined): string[] {
  return (value ?? '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean);
}

/**
 * Accepts only https URLs on the default port of a named, public host.
 * The URL parser normalises tricks such as 0x7f.1 or 2130706433 into dotted
 * IPv4, so refusing IP literals after parsing covers them too.
 */
export function publicHttpsUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError('invalid_input', 'That is not a valid URL.');
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (url.protocol !== 'https:') throw new AppError('invalid_input', 'Only https:// addresses are allowed.');
  if (url.username || url.password) throw new AppError('invalid_input', 'The address must not contain a username or password.');
  if (url.port) throw new AppError('invalid_input', 'The address must use the standard https port.');
  if (host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host)) throw new AppError('invalid_input', 'IP addresses are not allowed. Use a host name.');
  if (!host.includes('.') || BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new AppError('invalid_input', 'That host is not publicly reachable.');
  }
  return url;
}
