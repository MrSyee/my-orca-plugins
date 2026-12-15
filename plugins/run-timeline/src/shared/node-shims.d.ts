// Copied from shared/ by scripts/sync-shared.mjs. Edit shared/, not this file.
// Orca's typings do not ship Node's. Declare only what the plugins use.
declare module 'node:fs/promises' {
  export type Stats = { mtimeMs: number; size: number; isFile(): boolean; isDirectory(): boolean }
  export type Dirent = { name: string; isFile(): boolean; isDirectory(): boolean }
  export type FileHandle = {
    read(buffer: Uint8Array, offset: number, length: number, position: number): Promise<{ bytesRead: number }>
    close(): Promise<void>
  }
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function readdir(path: string): Promise<string[]>
  export function readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
  export function stat(path: string): Promise<Stats>
  export function open(path: string, flags: 'r'): Promise<FileHandle>
  export function mkdtemp(prefix: string): Promise<string>
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<string | undefined>
  export function writeFile(path: string, data: string, encoding: 'utf8'): Promise<void>
}

declare module 'node:path' {
  export function join(...parts: string[]): string
  export function dirname(path: string): string
  export function basename(path: string, suffix?: string): string
  export function resolve(...parts: string[]): string
}

declare module 'node:os' {
  export function homedir(): string
  export function tmpdir(): string
}

declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: readonly string[],
    options: { timeout?: number; maxBuffer?: number },
    callback: (error: Error | null, stdout: string, stderr: string) => void
  ): unknown
}

declare module 'node:tls' {
  /** Node 22.15+: PEM roots from Node's bundle, the OS store, or NODE_EXTRA_CA_CERTS. */
  export function getCACertificates(kind: 'bundled' | 'system' | 'extra' | 'default'): string[]
  const tls: { getCACertificates: typeof getCACertificates }
  export default tls
}

declare module 'node:https' {
  type Emitter = { on(event: string, listener: (...args: never[]) => void): unknown }
  export type IncomingMessage = Emitter & {
    statusCode?: number
    resume(): void
    setEncoding(encoding: 'utf8'): void
  }
  export type ClientRequest = Emitter & { destroy(error?: Error): void }
  export function get(url: string, options: { ca?: string[]; timeout?: number }, callback: (response: IncomingMessage) => void): ClientRequest
  const https: { get: typeof get }
  export default https
}

declare const process: { env: Record<string, string | undefined> }

