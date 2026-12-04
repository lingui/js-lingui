import type { I18n } from "@lingui/core"
import { I18nProvider, Trans } from "@lingui/solid"

export function HydrationApp(props: { i18n: I18n }) {
  return (
    <I18nProvider i18n={props.i18n}>
      <span data-testid="greeting">
        <Trans id="greeting" />
      </span>
    </I18nProvider>
  )
}
