import React, { Suspense, useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { ACTIVE_STRATEGY, switchLocale } from "./i18n"

const LazyPanel = React.lazy(() => import("./LazyPanel"))

const SUPPORTED_LOCALES = [
  { code: "en", label: "English (en)" },
  { code: "es", label: "Español (es)" },
  { code: "en-XA", label: "Pseudo Accented (en-XA)" },
  { code: "en-XB", label: "Pseudo RTL (en-XB)" },
]

export function App() {
  const { i18n } = useLingui()
  const [showLazy, setShowLazy] = useState(false)

  return (
    <div
      style={{
        fontFamily: "system-ui, sans-serif",
        maxWidth: 640,
        margin: "2rem auto",
        padding: "1rem",
      }}
    >
      <h1>
        <Trans>Hello World from the main chunk!</Trans>
      </h1>

      <p>
        <strong>Strategy:</strong> <code>{ACTIVE_STRATEGY}</code> |{" "}
        <strong>Active Locale:</strong> <code>{i18n.locale}</code>
      </p>

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.5rem",
          marginBottom: "1.5rem",
        }}
      >
        {SUPPORTED_LOCALES.map(({ code, label }) => (
          <button
            key={code}
            onClick={() => void switchLocale(code)}
            disabled={i18n.locale === code}
          >
            {label}
          </button>
        ))}
      </div>

      <hr />

      <div style={{ marginTop: "1.5rem" }}>
        <button onClick={() => setShowLazy((prev) => !prev)}>
          {showLazy ? (
            <Trans>Hide Lazy Chunk</Trans>
          ) : (
            <Trans>Load Lazy Chunk</Trans>
          )}
        </button>

        {showLazy && (
          <Suspense fallback={<p>Loading chunk...</p>}>
            <LazyPanel />
          </Suspense>
        )}
      </div>
    </div>
  )
}
