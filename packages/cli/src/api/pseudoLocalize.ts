import { parse, type Token } from "@messageformat/parser"
import pseudolocale from "pseudolocale"
import type { PseudoLocaleOptions } from "@lingui/conf"

const delimiter = "%&&&%"

/**
 * Regex should match HTML tags
 * It was taken from https://haacked.com/archive/2004/10/25/usingregularexpressionstomatchhtml.aspx/
 * Example: https://regex101.com/r/vf0O7o/1
 * Tag names also allow `.` and `-` in between, as named placeholders do.
 */
const HTMLRegex =
  /<\/?[a-zA-Z0-9_](?:[\w.-]*\w)?((\s+\w+(\s*=\s*(?:".*?"|'.*?'|[^'">\s]+))?)+\s*|\s*)\/?>/g

type Range = [start: number, end: number]

/**
 * Ranges of a parsed ICU message that hold text, as opposed to arguments,
 * formats and the names of plural and select cases.
 */
function getTextRanges(tokens: Token[]): Range[] {
  return tokens.flatMap((token) => {
    if (token.type === "content") {
      const { offset, text } = token.ctx
      return [[offset, offset + text.length]]
    }
    return "cases" in token
      ? token.cases.flatMap((item) => getTextRanges(item.tokens))
      : []
  })
}

/**
 * Put delimiters around everything that is not a text: ICU syntax and HTML tags.
 */
function addDelimiters(message: string, textRanges: Range[]) {
  const isText = new Array<boolean>(message.length).fill(false)

  for (const [start, end] of textRanges) {
    isText.fill(true, start, end)
  }
  for (const match of message.matchAll(HTMLRegex)) {
    isText.fill(false, match.index, match.index + match[0].length)
  }

  let result = ""
  let wasText = true
  for (let i = 0; i < message.length; i++) {
    if (isText[i] !== wasText) {
      result += delimiter
      wasText = isText[i]!
    }
    result += message[i]
  }

  return wasText ? result : result + delimiter
}

function removeDelimiters(message: string) {
  return message.replace(new RegExp(delimiter, "g"), "")
}

export default function (message: string, options: PseudoLocaleOptions = {}) {
  let tokens: Token[]
  try {
    tokens = parse(message)
  } catch {
    // The compiler reports the syntax error, with the message as it was written
    return message
  }

  return removeDelimiters(
    pseudolocale(addDelimiters(message, getTextRanges(tokens)), {
      prepend: "",
      append: "",
      ...options,
      delimiter,
    }),
  )
}
