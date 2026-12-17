import type { ReactNode } from "react";
import { VaultMark } from "@/components/vault-brand";
import Link from "next/link";

import { ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";

import styles from "./public-page.module.css";

export function PublicPage({
  children,
  desktop = false,
}: {
  children: ReactNode;
  desktop?: boolean;
}) {
  return (
    <div
      className={cn(
        styles.page,
        "flex min-h-dvh flex-col bg-background text-foreground",
      )}
    >
      {/* The desktop sign-in prompt has its own title bar and no home route. */}
      {desktop ? null : (
        <header className="flex items-center justify-between">
          <Link
            href="/"
            aria-label="Vault home"
            className="flex items-center gap-2 text-xl font-semibold tracking-tight"
          >
            <VaultMark className="w-6" />
            Vault
          </Link>
          <nav className="flex items-center gap-4 sm:gap-6">
            <Link
              href="/docs"
              className="py-3 text-sm font-medium text-foreground/75 transition-colors hover:text-foreground"
            >
              Docs
            </Link>
            <ThemeToggle
              variant="ghost"
              className="-mr-2 size-10 rounded-full"
            />
          </nav>
        </header>
      )}
      {children}
    </div>
  );
}
