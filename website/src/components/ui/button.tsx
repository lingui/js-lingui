import React from "react";
import Link from "@docusaurus/Link";
import cx from "clsx";

type ButtonProps = {
  href: string;
  children: string;
  isOutline?: boolean;
};

// The site loads Tailwind without its reset, so a <button> needs the font and cursor set here.
export function buttonStyles(isOutline?: boolean): string {
  return cx(
    "inline-flex min-h-10 cursor-pointer items-center justify-center border-2 border-solid border-primary py-2 font-[inherit] text-lg font-semibold no-underline transition-opacity hover:no-underline hover:opacity-90",
    isOutline ? "bg-transparent text-primary hover:bg-primary hover:text-white" : "bg-primary text-white!"
  );
}

export function Button(props: ButtonProps): React.ReactElement {
  return (
    <Link className={cx(buttonStyles(props.isOutline), "min-w-28 rounded-lg px-6")} to={props.href}>
      {props.children}
    </Link>
  );
}
