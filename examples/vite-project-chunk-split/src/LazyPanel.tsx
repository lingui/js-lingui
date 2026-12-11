import React from "react"
import { Trans } from "@lingui/react/macro"

export default function LazyPanel() {
  return (
    <div
      style={{
        marginTop: "1rem",
        padding: "1rem",
        border: "1px solid #ccc",
        borderRadius: 8,
        background: "#f9f9f9",
      }}
    >
      <h2>
        <Trans>Lazy Feature Panel</Trans>
      </h2>
      <p>
        <Trans>
          This message is split into its own per-chunk catalog and only downloaded when LazyPanel is imported!
        </Trans>
      </p>
    </div>
  )
}
