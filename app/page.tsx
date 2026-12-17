import { ArrowRight, LockKeyhole } from "lucide-react";
import Link from "next/link";

import { PublicPage } from "@/components/public-page";
import { TitleAccent } from "@/components/vault-brand";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import styles from "./page.module.css";

export default function Home() {
  return (
    <PublicPage>
      <main
        className={cn(
          styles.intro,
          "flex flex-1 flex-col items-center justify-center text-center",
        )}
      >
        <h1 className={cn("vault-display text-balance", styles.heading)}>
          A quiet place to <TitleAccent>write.</TitleAccent>
        </h1>
        <p className="mt-5 max-w-[26em] text-base leading-relaxed text-balance text-foreground/65 sm:text-lg">
          Write in Markdown, edit together in real&nbsp;time, and choose which
          pages to publish.
        </p>
        <Link
          href="/workspace"
          className={cn(
            buttonVariants({ size: "lg" }),
            "group mt-8 h-11 gap-3 px-5 has-data-[icon=inline-end]:pr-4",
          )}
        >
          Open Vault
          <ArrowRight
            aria-hidden="true"
            data-icon="inline-end"
            className="motion-safe:transition-transform motion-safe:group-hover:translate-x-1"
          />
        </Link>
      </main>

      <footer className="flex flex-wrap items-center justify-between gap-x-4 text-xs text-foreground/60 sm:text-sm">
        <span className="flex items-center gap-2">
          <LockKeyhole aria-hidden="true" className="size-3.5" />
          Private by default
        </span>
        <div className="flex gap-5 sm:gap-7">
          <Link
            href="/privacy"
            className="py-3 transition-colors hover:text-foreground"
          >
            Privacy
          </Link>
          <Link
            href="/terms"
            className="py-3 transition-colors hover:text-foreground"
          >
            Terms
          </Link>
        </div>
      </footer>
    </PublicPage>
  );
}
