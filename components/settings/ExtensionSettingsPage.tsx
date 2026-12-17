"use client";

import { useState, useTransition } from "react";

import {
  NumberControl,
  SaveStatus,
  SettingRow,
  SelectControl,
  ToggleControl,
} from "@/components/settings/PreferenceSettingsSections";
import { useServerSyncedState } from "@/components/settings/use-server-synced-state";
import { Button } from "@/components/ui/button";
import { FolderPicker } from "@/components/workspace/FolderPicker";
import { Input } from "@/components/ui/input";
import type {
  ExtensionSettingsField,
  ExtensionSettingsSection,
} from "@/lib/extensions/types";
import {
  resetUserExtensionSettingsAction,
  upsertUserExtensionSettingsAction,
} from "@/server/user-settings-actions";

type ExtensionSettingsPageProps = {
  extensionId: string;
  version: number;
  sections: readonly ExtensionSettingsSection[];
  /** Defaults merged with what the user has stored. */
  values: Record<string, unknown>;
  defaults: Record<string, unknown>;
  /** The user's own folders, for `folder` fields. Empty when none are declared. */
  folderOptions: Array<{
    id: string;
    name: string;
    parentId: string | null;
    path: string;
  }>;
  documentOptions: Array<{ id: string; title: string }>;
};

/**
 * One extension's settings, rendered generically from what the extension
 * declares in its `extensions/<name>/manifest.ts`.
 *
 * The same rows as core preferences. Every change saves through
 * `upsertUserExtensionSettingsAction`, which validates against the extension's
 * own schema on the server; this form only ever sends plain values.
 */
export function ExtensionSettingsPage({
  extensionId,
  version,
  sections,
  values: initialValues,
  defaults,
  folderOptions,
  documentOptions,
}: ExtensionSettingsPageProps) {
  const [values, setValues] = useServerSyncedState(initialValues);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function save(next: Record<string, unknown>) {
    const previous = values;
    setValues(next);
    setError(null);
    startTransition(async () => {
      try {
        await upsertUserExtensionSettingsAction({
          extensionId,
          settings: next,
        });
      } catch {
        // The server rejected the value against the extension's schema; put the
        // form back to what is actually stored rather than show a lie.
        setValues(previous);
        setError("That value was not accepted.");
      }
    });
  }

  function reset() {
    setError(null);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("extensionId", extensionId);
      await resetUserExtensionSettingsAction(formData);
      setValues(defaults);
    });
  }

  return (
    <div className="grid max-w-3xl gap-7">
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : (
        <SaveStatus saving={isPending} />
      )}

      {sections.map((section) => (
        <section key={section.id}>
          {sections.length > 1 || section.label ? (
            <h3 className="pb-2 text-sm font-medium text-muted-foreground">
              {section.label}
            </h3>
          ) : null}
          <div>
            {section.fields.map((field) => (
              <SettingRow
                key={field.key}
                title={field.label}
                description={field.description}
              >
                <FieldControl
                  field={field}
                  value={values[field.key]}
                  folderOptions={folderOptions}
                  documentOptions={documentOptions}
                  onChange={(value) => save({ ...values, [field.key]: value })}
                />
              </SettingRow>
            ))}
          </div>
        </section>
      ))}

      <footer className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-muted-foreground">
        <span>
          {extensionId} · v{version}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={isPending}
          onClick={reset}
        >
          Reset to defaults
        </Button>
      </footer>
    </div>
  );
}

function FieldControl({
  field,
  value,
  folderOptions,
  documentOptions,
  onChange,
}: {
  field: ExtensionSettingsField;
  value: unknown;
  folderOptions: Array<{
    id: string;
    name: string;
    parentId: string | null;
    path: string;
  }>;
  documentOptions: Array<{ id: string; title: string }>;
  onChange: (value: unknown) => void;
}) {
  switch (field.type) {
    case "toggle":
      return <ToggleControl checked={value === true} onChange={onChange} />;
    case "select":
      return (
        <SelectControl
          value={typeof value === "string" ? value : ""}
          options={field.options.map((option) => [option.value, option.label])}
          onChange={onChange}
        />
      );
    case "number":
      return (
        <NumberControl
          value={typeof value === "number" ? value : 0}
          min={field.min ?? Number.MIN_SAFE_INTEGER}
          max={field.max ?? Number.MAX_SAFE_INTEGER}
          step={field.step}
          onChange={onChange}
        />
      );
    case "text":
      return (
        <TextFieldControl
          value={typeof value === "string" ? value : ""}
          label={field.label}
          placeholder={field.placeholder}
          onCommit={onChange}
        />
      );
    case "folder": {
      const selected = typeof value === "string" && value ? value : null;
      // A chosen folder that has since been deleted is kept visible rather than
      // silently shown as the empty option — the stored value is still that id,
      // and the server falls back from it wherever it is used.
      const missing =
        selected !== null &&
        !folderOptions.some((option) => option.id === selected);

      return (
        <FolderPicker
          ariaLabel={field.label}
          className="w-56 max-w-full"
          groups={[
            {
              id: "own",
              folders: missing
                ? [
                    {
                      id: selected,
                      name: "Unavailable folder",
                      parentId: null,
                    },
                    ...folderOptions,
                  ]
                : folderOptions,
            },
          ]}
          value={selected}
          onChange={onChange}
          rootOption={{ label: field.emptyLabel }}
        />
      );
    }
    case "document": {
      const selected = typeof value === "string" ? value : "";
      const missing =
        selected && !documentOptions.some((option) => option.id === selected);
      return (
        <SelectControl
          wide
          value={selected}
          options={[
            ["", field.emptyLabel],
            ...(missing
              ? ([[selected, "Unavailable document"]] as [string, string][])
              : []),
            ...documentOptions.map(
              (option) => [option.id, option.title] as [string, string],
            ),
          ]}
          onChange={(next) => onChange(next || null)}
        />
      );
    }
  }
}

/** Text saves when the field is left, not per keystroke. */
function TextFieldControl({
  label,
  value,
  placeholder,
  onCommit,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);

  return (
    <Input
      aria-label={label}
      value={draft}
      placeholder={placeholder}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== value) {
          onCommit(draft);
        }
      }}
      className="w-56"
    />
  );
}
