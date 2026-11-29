import { useLinguiInternal } from "./I18nProvider"
import { TransNoContext, type TransProps } from "./TransNoContext"
import type { Element as JSXElement } from "solid-js"

export function Trans(props: TransProps): JSXElement {
  let errMessage: (() => string) | undefined

  if (process.env.NODE_ENV !== "production") {
    errMessage = () =>
      `Trans component was rendered without I18nProvider. ` +
      `Attempted to render message: ${props.message} id: ${props.id}. ` +
      `Make sure this component is rendered inside a I18nProvider.` +
      `\n\nThis often happens when multiple instances of @lingui/solid are installed ` +
      `(e.g. due to a version mismatch or misconfiguration in a monorepo). ` +
      `Verify you have only one version installed by running: ` +
      `npm ls @lingui/solid (or pnpm why @lingui/solid / yarn why @lingui/solid).`
  }

  const lingui = useLinguiInternal(errMessage)

  return (
    <TransNoContext
      {...props}
      lingui={{
        i18n: lingui.i18n,
        defaultComponent: lingui.defaultComponent,
      }}
    />
  )
}
