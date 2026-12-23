"use client";
import { useState } from "react";
import { Input, cx } from "./ui";

/** A password field that can show what was typed. A temporary password is read off a message and typed once. */
export function PasswordInput({ className, ...rest }: Omit<React.ComponentProps<"input">, "type">) {
  const [shown, setShown] = useState(false);
  return (
    <span className="relative block">
      <Input type={shown ? "text" : "password"} className={cx("pr-16", className)} autoCapitalize="none" autoCorrect="off" spellCheck={false} {...rest} />
      <button
        type="button"
        aria-label={shown ? "Hide password" : "Show password"}
        aria-pressed={shown}
        // The field keeps the focus, so the keyboard stays up on a phone.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setShown((v) => !v)}
        className="absolute inset-y-0 right-0 flex w-16 items-center justify-center rounded-md text-[13px] font-medium text-ink-2 hover:text-ink"
      >
        {shown ? "Hide" : "Show"}
      </button>
    </span>
  );
}
