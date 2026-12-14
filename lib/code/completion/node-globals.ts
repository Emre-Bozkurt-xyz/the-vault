/**
 * The part of Node a code block reaches for, described for completion after a
 * dot (`lib/code/typescript.worker.ts`). Run executes blocks in Node 22, so
 * there is no `document` here. Written by hand: `@types/node` is twenty times
 * the size and mostly about files and sockets a block has no use for. A test
 * checks each name against the list taken from Node itself (`std/javascript.json`).
 */
export const nodeGlobals = `
interface Console {
  log(...data: any[]): void; error(...data: any[]): void; warn(...data: any[]): void; info(...data: any[]): void; debug(...data: any[]): void;
  table(tabularData: any, properties?: readonly string[]): void; dir(value: any, options?: { depth?: number | null; colors?: boolean }): void;
  group(...label: any[]): void; groupCollapsed(...label: any[]): void; groupEnd(): void;
  time(label?: string): void; timeEnd(label?: string): void; timeLog(label?: string, ...data: any[]): void;
  count(label?: string): void; countReset(label?: string): void; assert(value: any, message?: string, ...data: any[]): void; trace(...data: any[]): void;
}
declare var console: Console;
interface Timeout { ref(): this; unref(): this; hasRef(): boolean; refresh(): this; close(): this; }
declare function setTimeout(callback: (...args: any[]) => void, ms?: number, ...args: any[]): Timeout;
declare function setInterval(callback: (...args: any[]) => void, ms?: number, ...args: any[]): Timeout;
declare function setImmediate(callback: (...args: any[]) => void, ...args: any[]): object;
declare function clearTimeout(timeout?: Timeout | number): void;
declare function clearInterval(timeout?: Timeout | number): void;
declare function clearImmediate(immediate?: object): void;
declare function queueMicrotask(callback: () => void): void;
declare function structuredClone<T>(value: T, options?: { transfer?: any[] }): T;
declare function atob(data: string): string;
declare function btoa(data: string): string;
interface NodeProcess {
  argv: string[]; env: Record<string, string | undefined>; version: string; versions: Record<string, string>; platform: string; arch: string; pid: number;
  exitCode?: number; exit(code?: number): never; cwd(): string; uptime(): number; nextTick(callback: (...args: any[]) => void, ...args: any[]): void;
  hrtime: { (time?: [number, number]): [number, number]; bigint(): bigint };
  memoryUsage(): { rss: number; heapTotal: number; heapUsed: number; external: number; arrayBuffers: number };
  on(event: string, listener: (...args: any[]) => void): this; once(event: string, listener: (...args: any[]) => void): this;
  stdout: { write(chunk: string | Uint8Array): boolean; columns?: number; isTTY?: boolean }; stderr: { write(chunk: string | Uint8Array): boolean };
  stdin: AsyncIterable<string> & { setEncoding(encoding: string): void; on(event: string, listener: (...args: any[]) => void): void };
}
declare var process: NodeProcess;
interface Performance { now(): number; timeOrigin: number; mark(name: string): void; measure(name: string, start?: string, end?: string): void; }
declare var performance: Performance;
interface Event { readonly type: string; readonly defaultPrevented: boolean; preventDefault(): void; }
declare var Event: { new (type: string): Event };
interface EventTarget { addEventListener(type: string, listener: (event: Event) => void): void; removeEventListener(type: string, listener: (event: Event) => void): void; dispatchEvent(event: Event): boolean; }
declare var EventTarget: { new (): EventTarget };
interface AbortSignal extends EventTarget { readonly aborted: boolean; readonly reason: any; throwIfAborted(): void; }
declare var AbortSignal: { abort(reason?: any): AbortSignal; timeout(ms: number): AbortSignal; any(signals: AbortSignal[]): AbortSignal };
interface AbortController { readonly signal: AbortSignal; abort(reason?: any): void; }
declare var AbortController: { new (): AbortController };
interface URLSearchParams {
  append(name: string, value: string): void; delete(name: string): void; get(name: string): string | null; getAll(name: string): string[];
  has(name: string): boolean; set(name: string, value: string): void; sort(): void; toString(): string; readonly size: number;
  forEach(callback: (value: string, key: string) => void): void; entries(): IterableIterator<[string, string]>; keys(): IterableIterator<string>;
  values(): IterableIterator<string>; [Symbol.iterator](): IterableIterator<[string, string]>;
}
declare var URLSearchParams: { new (init?: string | Record<string, string> | string[][]): URLSearchParams };
interface URL {
  href: string; readonly origin: string; protocol: string; username: string; password: string; host: string; hostname: string; port: string;
  pathname: string; search: string; readonly searchParams: URLSearchParams; hash: string; toString(): string; toJSON(): string;
}
declare var URL: { new (url: string, base?: string | URL): URL; canParse(url: string, base?: string): boolean };
interface TextEncoder { readonly encoding: string; encode(input?: string): Uint8Array; }
declare var TextEncoder: { new (): TextEncoder };
interface TextDecoder { readonly encoding: string; decode(input?: ArrayBuffer | ArrayBufferView): string; }
declare var TextDecoder: { new (label?: string): TextDecoder };
interface Buffer extends Uint8Array { toString(encoding?: string, start?: number, end?: number): string; equals(other: Uint8Array): boolean; write(text: string, offset?: number): number; readUInt8(offset?: number): number; }
declare var Buffer: { from(data: string | ArrayBuffer | readonly number[] | Uint8Array, encoding?: string): Buffer; alloc(size: number, fill?: string | number): Buffer; concat(list: readonly Uint8Array[]): Buffer; isBuffer(value: any): value is Buffer; byteLength(text: string, encoding?: string): number };
interface Crypto { randomUUID(): string; getRandomValues<T extends ArrayBufferView>(array: T): T; readonly subtle: object; }
declare var crypto: Crypto;
interface Headers { get(name: string): string | null; has(name: string): boolean; set(name: string, value: string): void; append(name: string, value: string): void; delete(name: string): void; forEach(callback: (value: string, key: string) => void): void; }
declare var Headers: { new (init?: Record<string, string>): Headers };
interface Response { readonly ok: boolean; readonly status: number; readonly statusText: string; readonly headers: Headers; readonly url: string; json(): Promise<any>; text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer>; clone(): Response; }
declare var Response: { new (body?: any, init?: { status?: number; headers?: Record<string, string> }): Response; json(data: any): Response };
declare function fetch(input: string | URL, init?: { method?: string; headers?: Record<string, string>; body?: any; signal?: AbortSignal }): Promise<Response>;
declare module "*";
`;
