import {
  Show,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  useContext,
  type Accessor,
  type Component,
  type Element as JSXElement,
  type ParentProps,
} from "solid-js"
import type { I18n } from "@lingui/core"
import type { TransRenderProps } from "./TransNoContext"

export type I18nContext = {
  i18n: Accessor<I18n>
  _: I18n["_"]
  defaultComponent?: Accessor<Component<TransRenderProps> | undefined>
}

export type I18nProviderProps = ParentProps<{
  i18n: I18n
  defaultComponent?: Component<TransRenderProps>
}>

export const LinguiContext = createContext<I18nContext | null>(null)

export const useLinguiInternal = (
  devErrorMessage?: string | (() => string),
): I18nContext => {
  const context = useContext(LinguiContext)
  if (process.env.NODE_ENV !== "production" && context == null) {
    throw new Error(
      (typeof devErrorMessage === "function"
        ? devErrorMessage()
        : devErrorMessage) ??
        "useLingui hook was used without I18nProvider." +
          "\n\nThis often happens when multiple instances of @lingui/solid are installed " +
          "(e.g. due to a version mismatch or misconfiguration in a monorepo). " +
          "Verify you have only one version installed by running: " +
          "npm ls @lingui/solid (or pnpm why @lingui/solid / yarn why @lingui/solid).",
    )
  }
  return context as I18nContext
}

export function useLingui(): I18nContext {
  return useLinguiInternal()
}

export function I18nProvider(props: I18nProviderProps): JSXElement {
  const [revision, setRevision] = createSignal(0)
  const i18nSignal = createMemo(
    () => {
      revision()
      return props.i18n
    },
    { equals: false },
  )
  const defaultComponent = createMemo(() => props.defaultComponent)
  const translate: I18n["_"] = ((...args: Parameters<I18n["_"]>) =>
    i18nSignal().t(...args)) as I18n["_"]
  const context: I18nContext = {
    i18n: i18nSignal,
    _: translate,
    defaultComponent,
  }

  createEffect(
    () => props.i18n,
    (i18n) => {
      const unsubscribe = i18n.on("change", () =>
        setRevision((value) => value + 1),
      )
      // Account for changes between the initial read and subscription.
      setRevision((value) => value + 1)
      return unsubscribe
    },
  )

  return (
    <Show when={!!i18nSignal().locale}>
      <LinguiContext value={context}>{props.children}</LinguiContext>
    </Show>
  )
}
