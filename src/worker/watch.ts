// fs.watch wrappers: recursive where the platform supports it (Windows, macOS), falling back to
// a shallow watch on the same folder when it does not (Linux). The caller debounces.
import * as fsNode from 'node:fs'

export type WatchHandle = { dispose(): void }

/**
 * Watches each folder for any change. Missing folders are skipped (the rescan re-checks the
 * workspace and rebuilds the watchers, so a folder that appears later gets watched then).
 */
export function watchDirs(paths: string[], onChange: () => void, log: (message: string) => void): WatchHandle {
  const watchers: fsNode.FSWatcher[] = []
  let closed = false
  const fire = (): void => {
    if (!closed) onChange()
  }
  const start = (path: string, recursive: boolean): boolean => {
    try {
      const watcher = fsNode.watch(path, { recursive }, fire)
      watcher.on('error', (error) => {
        log(`watcher error on ${path}: ${String((error as Error).message)}`)
      })
      watchers.push(watcher)
      return true
    } catch (error) {
      log(`cannot watch ${path} (recursive=${recursive}): ${String((error as Error).message)}`)
      return false
    }
  }
  for (const path of paths) {
    if (!start(path, true)) start(path, false)
  }
  return {
    dispose() {
      closed = true
      for (const watcher of watchers) {
        try {
          watcher.close()
        } catch {
          // already closed
        }
      }
    }
  }
}
