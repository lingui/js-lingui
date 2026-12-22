import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "@docusaurus/Link";
import useBaseUrl from "@docusaurus/useBaseUrl";
import cx from "clsx";
import { Check, ChevronDown, Copy } from "lucide-react";
import { buttonStyles } from "./ui/button";

type CopyOption = {
  id: string;
  title: string;
  description: string;
  text: string;
};

const options: CopyOption[] = [
  {
    id: "prompt",
    title: "Copy setup prompt",
    description: "Your agent installs Lingui for your framework and checks that it works",
    text: "Set up Lingui in this project by following https://lingui.dev/setup.md",
  },
  {
    id: "skills",
    title: "Copy skills install command",
    description: "Teaches your agent Lingui setup and best practices",
    text: "npx skills add lingui/skills",
  },
];

async function writeToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Some browsers and embedded views deny the Clipboard API; the older copy command still works there.
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    textarea.remove();
    return copied;
  }
}

export function AgentSetupButton(): React.ReactElement {
  const [copied, setCopied] = useState(false);
  // The hero clips its overflow, so the open menu is rendered in a portal at a fixed position.
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const menuOpen = menuPosition !== null;
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const closeMenu = () => setMenuPosition(null);
  const toggleMenu = () => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (menuOpen || !rect) return closeMenu();
    setMenuPosition({ top: rect.bottom + 8, left: Math.max(8, rect.right - 320) });
  };
  const aiToolsUrl = useBaseUrl("/ai-tools");

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!containerRef.current?.contains(target) && !menuRef.current?.contains(target)) closeMenu();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      closeMenu();
      toggleRef.current?.focus();
    };
    // The menu sits at the end of the page, so move focus into it for keyboard users.
    menuRef.current?.querySelector("button")?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", closeMenu, { passive: true });
    window.addEventListener("resize", closeMenu);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", closeMenu);
      window.removeEventListener("resize", closeMenu);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timeout);
  }, [copied]);

  const copy = async (option: CopyOption) => {
    closeMenu();
    if (await writeToClipboard(option.text)) setCopied(true);
  };

  return (
    <div ref={containerRef} className="inline-flex">
      <button
        type="button"
        onClick={() => copy(options[0])}
        className={cx(buttonStyles(true), "gap-2 whitespace-nowrap rounded-l-lg px-5")}
      >
        {copied ? <Check className="size-4.5" aria-hidden /> : <Copy className="size-4.5" aria-hidden />}
        {/* Both labels share one grid cell, so the button keeps its width when the label changes. */}
        <span className="grid justify-items-start" aria-live="polite">
          <span className={cx("col-start-1 row-start-1", copied && "invisible")}>Agent setup</span>
          <span className={cx("col-start-1 row-start-1", !copied && "invisible")}>Copied</span>
        </span>
      </button>
      <button
        type="button"
        ref={toggleRef}
        aria-label="More ways to set up Lingui with a coding agent"
        aria-expanded={menuOpen}
        onClick={toggleMenu}
        className={cx(buttonStyles(true), "rounded-r-lg border-l-0 px-2.5")}
      >
        <ChevronDown className="size-4.5" aria-hidden />
      </button>

      {menuPosition &&
        createPortal(
          <div
            ref={menuRef}
            style={menuPosition}
            className="fixed z-50 w-80 rounded-xl border border-secondary/25 bg-white p-2 text-left shadow-xl dark:border-white/10 dark:bg-zinc-800"
          >
            {options.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => copy(option)}
                className="flex w-full cursor-pointer flex-col gap-0.5 rounded-lg border-0 bg-transparent px-3 py-2 text-left font-[inherit] hover:bg-zinc-100 dark:hover:bg-white/10"
              >
                <span className="text-[0.95rem] font-semibold text-heading">{option.title}</span>
                <span className="text-sm text-secondary">{option.description}</span>
              </button>
            ))}
            <div className="mx-1 mt-1 border-t border-secondary/25 px-2 pt-2 pb-1 text-center text-sm dark:border-white/10">
              <Link to={aiToolsUrl}>All AI tools</Link>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
