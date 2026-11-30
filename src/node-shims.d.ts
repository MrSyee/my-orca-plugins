// Orca's typings do not ship Node's. Declare only what the worker uses.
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

declare const process: { env: Record<string, string | undefined> }

