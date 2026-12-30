import {
  CompiledMessage,
  compileMessageOrThrow,
} from "@lingui/message-utils/compileMessage"

type MessagePlaceholders = {
  /** Every argument used by the message */
  used: Set<string>
  /** Arguments whose value is displayed */
  displayed: Set<string>
}

function collectPlaceholders(
  tokens: CompiledMessage,
  placeholders: MessagePlaceholders,
  pluralArgument?: string,
) {
  tokens.forEach((token) => {
    if (typeof token === "string") {
      if (token === "#" && pluralArgument !== undefined) {
        placeholders.displayed.add(pluralArgument)
      }
      return
    }

    const [name, type, format] = token
    const argument = `{${name}}`
    placeholders.used.add(argument)

    if (type !== "plural" && type !== "selectordinal" && type !== "select") {
      placeholders.displayed.add(argument)
      return
    }

    Object.entries(format as Record<string, CompiledMessage>).forEach(
      ([key, choice]) => {
        // `offset` sits next to the choices, and is a number
        if (key !== "offset" || Array.isArray(choice)) {
          collectPlaceholders(
            choice,
            placeholders,
            type === "select" ? pluralArgument : argument,
          )
        }
      },
    )
  })

  return placeholders
}

/** Throws when the message is not valid ICU MessageFormat. */
export function getPlaceholders(message: string): MessagePlaceholders {
  return collectPlaceholders(compileMessageOrThrow(message), {
    used: new Set(),
    displayed: new Set(),
  })
}

/**
 * An argument which only selects a form may be left out, because not every
 * language needs that form.
 */
export function comparePlaceholders(
  source: MessagePlaceholders,
  translation: MessagePlaceholders,
) {
  return {
    unknown: [...translation.used].filter((name) => !source.used.has(name)),
    missing: [...source.displayed].filter(
      (name) => !translation.used.has(name),
    ),
  }
}
