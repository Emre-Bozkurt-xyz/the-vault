import { Instrument_Serif } from "next/font/google";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import styles from "./vault-brand.module.css";

const italic = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: "italic",
});

/** The folded paper mark from app/icon.svg, without its app tile. */
export function VaultMark({ className }: { className: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 840 667"
      className={className}
      fill="currentColor"
    >
      <path
        opacity=".8"
        d="M26.78 63.81A46 46 0 0 1 69.2 0H249.42A46 46 0 0 1 291.84 28.19L533.22 603.19A46 46 0 0 1 490.8 667H310.58A46 46 0 0 1 268.16 638.81Z"
      />
      <path d="M548.16 28.19A46 46 0 0 1 590.58 0H705L787.75 124.48L571.84 638.81A46 46 0 0 1 529.42 667H349.2A46 46 0 0 1 306.78 603.19Z" />
      <path
        fill="var(--background)"
        opacity=".48"
        d="M705 0L787.75 124.48H688.85A24 24 0 0 1 666.72 91.19Z"
      />
    </svg>
  );
}

export function TitleAccent({ children }: { children: ReactNode }) {
  return <em className={cn(italic.className, styles.accent)}>{children}</em>;
}
