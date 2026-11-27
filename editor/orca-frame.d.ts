// Ambient types for the frame API the editor shell injects as window.orca.
// Kept minimal on purpose: every call result is validated at runtime by the editor code.
export {}

declare global {
  interface Window {
    orca: OrcaFrameApi
  }
}

export interface OrcaFrameApi {
  readonly api: { readonly major: number; readonly minor: number }
  readonly host: {
    call(method: string, params?: unknown): Promise<unknown>
    has(method: string): boolean
  }
  on(event: string, handler: (payload: unknown) => void): { dispose(): void }
  readonly plugin: {
    request<T = unknown>(name: string, input?: unknown): Promise<T>
    on(event: string, handler: (payload: unknown) => void): { dispose(): void }
  }
  readonly document: {
    get(): Promise<{
      version: number
      readOnly: boolean
      content: { kind: 'text' | 'bytes'; text?: string; bytes?: ArrayBuffer }
    }>
    onDidChange(handler: (doc: unknown) => void): { dispose(): void }
  }
}
