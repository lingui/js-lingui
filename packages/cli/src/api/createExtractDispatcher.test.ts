import { createExtractDispatcher } from "./createExtractDispatcher.js"

describe("createExtractDispatcher", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("should not start a debounced run while the previous one is still running", async () => {
    const finishers: Array<() => void> = []
    const extract = vi.fn(
      () => new Promise<void>((resolve) => finishers.push(resolve)),
    )
    const dispatch = createExtractDispatcher({ debounce: 50, extract })

    dispatch(["a.ts"])
    await vi.advanceTimersByTimeAsync(50)
    expect(extract).toHaveBeenCalledTimes(1)
    expect(extract).toHaveBeenLastCalledWith(["a.ts"])

    // another file changes while the first run is still in flight
    dispatch(["b.ts"])
    await vi.advanceTimersByTimeAsync(50)
    expect(extract).toHaveBeenCalledTimes(1)

    finishers[0]!()
    await vi.advanceTimersByTimeAsync(0)
    expect(extract).toHaveBeenCalledTimes(2)
    expect(extract).toHaveBeenLastCalledWith(["b.ts"])
  })

  it("should collapse rapid events into a single run with all changed files", async () => {
    const extract = vi.fn(() => Promise.resolve())
    const dispatch = createExtractDispatcher({ debounce: 50, extract })

    dispatch(["a.ts"])
    dispatch(["b.ts"])
    dispatch(["a.ts"])
    expect(extract).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(50)
    expect(extract).toHaveBeenCalledTimes(1)
    expect(extract).toHaveBeenCalledWith(["a.ts", "b.ts"])
  })

  it("should chain runs one after another when debounce is not set", async () => {
    const finishers: Array<() => void> = []
    const extract = vi.fn(
      () => new Promise<void>((resolve) => finishers.push(resolve)),
    )
    const dispatch = createExtractDispatcher({ extract })

    dispatch(["a.ts"])
    dispatch(["b.ts"])
    await vi.advanceTimersByTimeAsync(0)
    expect(extract).toHaveBeenCalledTimes(1)

    finishers[0]!()
    await vi.advanceTimersByTimeAsync(0)
    expect(extract).toHaveBeenCalledTimes(2)
    expect(extract).toHaveBeenLastCalledWith(["b.ts"])
  })
})
