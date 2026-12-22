/**
 * Creates a function that runs `extract` for watcher events.
 * When `debounce` (ms) is set, events are collected and run together once they
 * stop arriving for that long.
 *
 * Runs never overlap: each one starts after the previous one has finished,
 * otherwise concurrent runs read and write the same catalog files.
 */
export function createExtractDispatcher(options: {
  debounce?: number
  extract: (filePaths?: string[]) => Promise<unknown>
}) {
  const changedPaths = new Set<string>()
  let debounceTimer: NodeJS.Timeout | undefined
  let previousExtract: Promise<unknown> = Promise.resolve()

  const enqueue = (filePaths?: string[]) => {
    previousExtract = previousExtract.then(() => options.extract(filePaths))
    return previousExtract
  }

  return (filePaths?: string[]) => {
    // Skip debouncing if not enabled
    if (!options.debounce) {
      return enqueue(filePaths)
    }

    filePaths?.forEach((path) => changedPaths.add(path))

    // Clear the previous timer if there is any, and schedule the next
    debounceTimer && clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      const paths = [...changedPaths]
      changedPaths.clear()

      enqueue(paths)
    }, options.debounce)
  }
}
