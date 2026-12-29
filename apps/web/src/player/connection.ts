/*
 * Reading a file in many small steps. The library that reads it ends a request
 * whenever it has enough for the moment and starts another right where it left
 * off, and after a jump it reads at two places for a while. Many hosts take
 * seconds to answer while another connection is open. So there is only one
 * here: it stays open between two steps, and the newest place goes first.
 */

/** How long the connection waits for the next step before an older place gets its turn. */
const GRACE = 250;

/** A request to the host. `at` is the next byte it delivers. */
interface Line {
  at: number;
  controller: AbortController;
  /** Missing until the host answers. */
  answer: { headers: Headers; reader: ReadableStreamDefaultReader<Uint8Array> } | null;
  /** Taken up again after a pause, and nothing came since. The host may have hung up in the meantime. */
  resumed: boolean;
}
/** One place in the file that is being read. It has no line while it waits for its turn. */
interface Place { at: number; line: Line | null; reading: boolean; over: boolean; init: RequestInit }

export class Connections {
  private kept: Line | null = null;
  private current: Place | null = null;
  private queue: { place: Place; go: () => void }[] = [];
  private closed = false;
  private turn: ReturnType<typeof setTimeout> | undefined;
  /** Where the file was found after redirects. Saves going through them each time. */
  private found: string | null = null;

  /** Whether the host ever delivered part of the file. */
  answered = false;

  constructor(private readonly url: string, private readonly ask: typeof fetch = (...args) => fetch(...args), /** Sees everything that is read. */ private readonly watch?: (at: number, bytes: Uint8Array) => void) {}

  readonly fetch: typeof fetch = async (_, init) => {
    const at = Number(/^bytes=(\d+)-$/.exec(new Headers(init?.headers).get('range') ?? '')?.[1] ?? Number.NaN);
    if (Number.isNaN(at)) throw new Error('Unexpected range.');
    const place: Place = { at, line: null, reading: false, over: false, init: { ...init, signal: null } };
    init?.signal?.addEventListener('abort', () => this.finish(place), { once: true });
    let refused = await this.connect(place);
    while (!refused && !place.line) refused = await this.reconnect(place);
    if (refused) { this.finish(place); return refused; }
    const body = new ReadableStream<Uint8Array>({
      pull: async (stream) => {
        const chunk = await this.next(place);
        if (chunk) return stream.enqueue(chunk);
        this.finish(place);
        stream.close();
      },
      cancel: () => this.finish(place),
    }, { highWaterMark: 0 });
    return new Response(body, { status: 206, headers: place.line?.answer?.headers });
  };

  close() {
    this.closed = true;
    clearTimeout(this.turn);
    this.kept?.controller.abort();
    this.current?.line?.controller.abort();
    this.kept = null;
    for (const { go } of this.queue.splice(0)) go();
  }

  /** Gives a place the only connection. Returns what the host said when that is not the part that was asked for. */
  private async connect(place: Place): Promise<Response | null> {
    if (this.closed || place.over) throw new DOMException('Closed.', 'AbortError');
    if (this.current !== place) this.current?.line?.controller.abort();
    if (this.current && this.current !== place) this.current.line = null;
    this.current = place;
    clearTimeout(this.turn);
    const { kept } = this;
    this.kept = null;
    if (kept?.at === place.at) {
      place.line = { ...kept, resumed: true };
      return null;
    }
    kept?.controller.abort();

    const line: Line = { at: place.at, controller: new AbortController(), answer: null, resumed: false };
    place.line = line;
    const headers = new Headers(place.init.headers);
    headers.set('range', `bytes=${place.at}-`);
    const ask = (url: string) => this.ask(url, { ...place.init, headers, signal: line.controller.signal });
    try {
      let response = await ask(this.found ?? this.url);
      if (!response.ok && this.found) {
        this.found = null;
        response = await ask(this.url);
      }
      if (response.status !== 206 || !response.body) return response;
      this.found = response.url || null;
      this.answered = true;
      line.answer = { headers: response.headers, reader: response.body.getReader() };
      return null;
    } catch (error) {
      if (place.line !== line && !place.over && !this.closed) return null; // A newer place took over.
      throw error;
    }
  }

  private async reconnect(place: Place): Promise<Response | null> {
    if (this.current !== place && (this.current || this.kept) && !this.closed) {
      await new Promise<void>((go) => { this.queue.push({ place, go }); this.pass(); });
    }
    return this.connect(place);
  }

  private async next(place: Place): Promise<Uint8Array | null> {
    while (!place.over) {
      const { line } = place;
      if (!line?.answer) {
        const refused = await this.reconnect(place);
        if (refused) throw new Error(`The host answered with ${refused.status}.`);
        continue;
      }
      place.reading = true;
      try {
        const { done, value } = await line.answer.reader.read();
        if (place.line !== line) continue;
        if (value) {
          line.resumed = false;
          this.watch?.(place.at, value);
          place.at += value.length;
          line.at = place.at;
          return value;
        }
        if (done && !line.resumed) return null;
      } catch (error) {
        if (place.over || this.closed || (place.line === line && !line.resumed)) throw error;
      } finally {
        place.reading = false;
      }
      if (place.line === line) place.line = null;
    }
    return null;
  }

  /** Reading pauses here. The connection waits for whoever carries on at the same spot. */
  private finish(place: Place) {
    if (place.over) return;
    place.over = true;
    this.queue = this.queue.filter((entry) => { if (entry.place === place) entry.go(); return entry.place !== place; });
    if (this.current !== place) return;
    this.current = null;
    const { line } = place;
    place.line = null;
    // Bytes on their way to a reader that is gone would be missing later.
    if (line?.answer && !place.reading && !this.closed) this.kept = line;
    else line?.controller.abort();
    this.pass();
  }

  /** Gives the next one in line its turn, once nobody carries on with the open connection. */
  private pass() {
    clearTimeout(this.turn);
    if (this.queue.length && !this.current) this.turn = setTimeout(() => this.queue.pop()?.go(), this.kept ? GRACE : 0);
  }
}
