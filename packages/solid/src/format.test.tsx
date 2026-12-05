import { mockConsole } from "@lingui/test-utils"
import type { JSX } from "@solidjs/web"
import { render } from "@solidjs/testing-library"
import { formatElements } from "./format"

describe("formatElements", function () {
  const html = (elements: () => JSX.Element) =>
    render(() => <>{elements()}</>).container.innerHTML

  it("should return string when there are no elements", function () {
    expect(formatElements("")).toEqual("")
    expect(formatElements("Text only")).toEqual("Text only")
  })

  it("should format unpaired elements", function () {
    expect(html(() => formatElements("<0/>", { 0: () => <br /> }))).toEqual(
      "<br>",
    )
  })

  it("should format paired elements", function () {
    expect(
      html(() =>
        formatElements("<0>Inner</0>", {
          0: (props) => <strong>{props.children}</strong>,
        }),
      ),
    ).toEqual("<strong>Inner</strong>")

    expect(
      html(() =>
        formatElements("Before <0>Inner</0> After", {
          0: (props) => <strong>{props.children}</strong>,
        }),
      ),
    ).toEqual("Before <strong>Inner</strong> After")
  })

  it("should preserve element props", function () {
    expect(
      html(() =>
        formatElements("<0>About</0>", {
          0: (props) => <a href="/about">{props.children}</a>,
        }),
      ),
    ).toEqual('<a href="/about">About</a>')
  })

  it("should preserve newlines", function () {
    expect(
      html(() =>
        formatElements("<0>Inn\ner</0>", {
          0: (props) => <strong>{props.children}</strong>,
        }),
      ),
    ).toEqual("<strong>Inn\ner</strong>")

    expect(
      html(() =>
        formatElements("Before <0>Inn\r\ner</0> After", {
          0: (props) => <strong>{props.children}</strong>,
        }),
      ),
    ).toEqual("Before <strong>Inn\r\ner</strong> After")

    expect(
      html(() =>
        formatElements("<0>Ab\rout</0>", {
          0: (props) => <a href="/about">{props.children}</a>,
        }),
      ),
    ).toEqual('<a href="/about">Ab\rout</a>')
  })

  it("should preserve named element props", function () {
    expect(
      html(() =>
        formatElements("<named>About</named>", {
          named: (props) => <a href="/about">{props.children}</a>,
        }),
      ),
    ).toEqual('<a href="/about">About</a>')
  })

  it("should format paired elements whose names use the macro charset", function () {
    const link = (props: { children?: JSX.Element }) => (
      <a href="/terms">{props.children}</a>
    )

    for (const name of ["terms-link", "terms_link", "terms.link"]) {
      expect(
        html(() =>
          formatElements(`<${name}>Terms</${name}>`, { [name]: link }),
        ),
      ).toEqual('<a href="/terms">Terms</a>')
    }

    expect(
      html(() =>
        formatElements(
          "I agree to the <terms-link>Terms</terms-link> and the <privacy-link>Privacy Policy</privacy-link>.",
          {
            "terms-link": link,
            "privacy-link": (props) => <a href="/privacy">{props.children}</a>,
          },
        ),
      ),
    ).toEqual(
      'I agree to the <a href="/terms">Terms</a> and the <a href="/privacy">Privacy Policy</a>.',
    )
  })

  it("should format unpaired elements whose names use the macro charset", function () {
    for (const name of ["terms-link", "terms_link", "terms.link"]) {
      expect(
        html(() => formatElements(`text<${name}/>`, { [name]: () => <br /> })),
      ).toEqual("text<br>")
    }
  })

  it("should preserve nested named element props", function () {
    expect(
      html(() =>
        formatElements("<named>About <b>us</b></named>", {
          named: (props) => <a href="/about">{props.children}</a>,
          b: (props) => <strong>{props.children}</strong>,
        }),
      ),
    ).toBe('<a href="/about">About <strong>us</strong></a>')
  })

  it("should format nested elements", function () {
    expect(
      html(() =>
        formatElements("<0><1>Deep</1></0>", {
          0: (props) => <a href="/about">{props.children}</a>,
          1: (props) => <strong>{props.children}</strong>,
        }),
      ),
    ).toEqual('<a href="/about"><strong>Deep</strong></a>')

    expect(
      html(() =>
        formatElements(
          "Before \n<0>Inside <1>\nNested</1>\n Between <2/> After</0>",
          {
            0: (props) => <a href="/about">{props.children}</a>,
            1: (props) => <strong>{props.children}</strong>,
            2: () => <br />,
          },
        ),
      ),
    ).toEqual(
      'Before \n<a href="/about">Inside <strong>\nNested</strong>\n Between <br> After</a>',
    )
  })

  it("should ignore non existing element", function () {
    mockConsole((console) => {
      expect(html(() => formatElements("<0>First</0>"))).toEqual("First")
      expect(html(() => formatElements("<0>First</0>Second"))).toEqual(
        "FirstSecond",
      )
      expect(html(() => formatElements("First<0>Second</0>Third"))).toEqual(
        "FirstSecondThird",
      )
      expect(html(() => formatElements("Fir<0/>st"))).toEqual("First")
      expect(html(() => formatElements("<tag>text</tag>"))).toEqual("text")
      expect(html(() => formatElements("text <br/>"))).toEqual("text ")

      expect(console.warn).not.toBeCalled()
      expect(console.error).toBeCalledTimes(6)
    })
  })

  it("should ignore elements named like Object.prototype members", function () {
    mockConsole((console) => {
      expect(
        html(() =>
          formatElements("<constructor>a</constructor>b", {
            0: (props) => <em>{props.children}</em>,
          }),
        ),
      ).toEqual("ab")
      expect(html(() => formatElements("a<toString/>b"))).toEqual("ab")

      expect(console.error).toBeCalledTimes(2)
    })
  })

  it("should ignore incorrect tags and print them as a text", function () {
    mockConsole((console) => {
      expect(html(() => formatElements("text</0>"))).toEqual("text&lt;/0&gt;")
      expect(html(() => formatElements("text<0 />"))).toEqual("text&lt;0 /&gt;")

      expect(console.warn).not.toBeCalled()
      expect(console.error).not.toBeCalled()
    })
  })

  it("should ignore paired element used as unpaired", function () {
    expect(
      html(() =>
        formatElements("text<0/>", {
          0: (props) => <span>{props.children}</span>,
        }),
      ),
    ).toEqual("text<span></span>")
  })

  it("should ignore paired named element used as unpaired", function () {
    expect(
      html(() =>
        formatElements("text<named/>", {
          named: (props) => <span>{props.children}</span>,
        }),
      ),
    ).toEqual("text<span></span>")
  })

  it("should create two children with distinct DOM nodes", function () {
    const { container } = render(() => (
      <>
        {formatElements("<div><0/><0/></div>", {
          div: (props) => <div>{props.children}</div>,
          0: () => <span>hi</span>,
        })}
      </>
    ))
    const spans = Array.from(container.querySelectorAll("span"))

    expect(spans).toHaveLength(2)
    expect(spans[0]?.textContent).toBe("hi")
    expect(spans[1]?.textContent).toBe("hi")
    expect(spans[0]).not.toBe(spans[1])
  })
})
