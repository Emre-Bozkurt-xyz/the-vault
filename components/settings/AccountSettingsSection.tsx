"use client";

import { Check, LockKeyhole } from "lucide-react";

import { GitHubMark, GoogleMark } from "@/components/provider-marks";

import { ProfileSettingsForm } from "@/components/profile-settings-form";
import { SignOutSubmitButton } from "@/components/pwa/SignOutSubmitButton";
import { ThemeToggle } from "@/components/theme-toggle";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  connectGithubAction,
  connectGoogleAction,
  signOutAction,
} from "@/server/auth-actions";

type AccountSettingsSectionProps = {
  profile: {
    email: string | null;
    image: string | null;
    nickname: string | null;
    username: string | null;
  };
  connectedProviders: {
    github: boolean;
    google: boolean;
  };
  connected?: string;
  error?: string;
  saved?: string;
};

export function AccountSettingsSection({
  profile,
  connectedProviders,
  connected,
  error,
  saved,
}: AccountSettingsSectionProps) {
  const name = profile.nickname ?? profile.email ?? "Vault user";
  const fallback = name.slice(0, 1).toUpperCase();

  return (
    <div className="divide-y divide-border/60">
      <section className="pb-6">
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <Avatar className="size-11 shrink-0">
            <AvatarImage src={profile.image ?? undefined} alt={name} />
            <AvatarFallback className="bg-sidebar-accent text-lg">
              {fallback}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1 basis-40">
            <h2 className="truncate text-base font-medium">{name}</h2>
            <p className="truncate text-[0.8125rem] text-muted-foreground">
              {profile.email ?? (profile.username && `@${profile.username}`)}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle variant="ghost" className="text-muted-foreground" />
            <form action={signOutAction}>
              <SignOutSubmitButton />
            </form>
          </div>
        </div>
        <ProfileSettingsForm
          username={profile.username ?? ""}
          nickname={profile.nickname ?? ""}
          error={error}
          saved={saved}
        />
      </section>

      <section className="py-5">
        <h2 className="mb-2 font-medium">Sign-in methods</h2>
        {connected === "google" || connected === "github" ? (
          <p role="status" className="mb-2 text-sm text-muted-foreground">
            {connected === "google" ? "Google" : "GitHub"} is connected.
          </p>
        ) : null}
        <AuthProviderRow
          providerName="GitHub"
          connected={connectedProviders.github}
          connectAction={connectGithubAction}
        />
        <AuthProviderRow
          providerName="Google"
          connected={connectedProviders.google}
          connectAction={connectGoogleAction}
        />
      </section>

      <p className="flex items-start gap-2 pt-5 text-xs leading-5 text-muted-foreground">
        <LockKeyhole aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        Your documents and uploads are private by default.
      </p>
    </div>
  );
}

function AuthProviderRow({
  providerName,
  connected,
  connectAction,
}: {
  providerName: "GitHub" | "Google";
  connected: boolean;
  connectAction: () => Promise<void>;
}) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-3">
      <span className="flex items-center gap-3 text-sm [&>svg]:size-4">
        {providerName === "GitHub" ? <GitHubMark /> : <GoogleMark />}
        {providerName}
      </span>
      {connected ? (
        <span className="flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
          <Check className="size-3.5" /> Connected
        </span>
      ) : (
        <form action={connectAction}>
          <Button
            type="submit"
            size="sm"
            variant="outline"
            aria-label={`Connect ${providerName}`}
          >
            Connect
          </Button>
        </form>
      )}
    </div>
  );
}
