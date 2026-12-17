"use client";

import { Moon, Sun } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useVaultTheme } from "@/components/theme-provider";
import { cn } from "@/lib/utils";

export function ThemeToggle({
  className,
  variant = "outline",
}: {
  className?: string;
  variant?: "outline" | "ghost";
}) {
  const { setTheme } = useVaultTheme();

  return (
    <Button
      type="button"
      variant={variant}
      size="icon"
      aria-label="Toggle theme"
      title="Toggle theme"
      onClick={() => {
        // The applied class also covers Graphite, Midnight and the system preference.
        setTheme(
          document.documentElement.classList.contains("dark")
            ? "light"
            : "dark",
        );
      }}
      // Anchor the overlaid icon to the button even when the page scrolls.
      className={cn("relative", className)}
    >
      <Moon className="scale-100 rotate-0 motion-safe:transition-transform dark:scale-0 dark:-rotate-90" />
      <Sun className="absolute scale-0 rotate-90 motion-safe:transition-transform dark:scale-100 dark:rotate-0" />
    </Button>
  );
}
