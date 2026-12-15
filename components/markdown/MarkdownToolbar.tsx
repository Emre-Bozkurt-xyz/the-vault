"use client";

import {
  useRef,
  useSyncExternalStore,
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  Bold,
  Braces,
  ChartColumn,
  ChevronDown,
  Code,
  Grid2x2,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  PanelsTopLeft,
  Pilcrow,
  Plus,
  Quote,
  SquareCode,
  Table2,
} from "lucide-react";

import { useKeybindings } from "@/components/shortcuts/KeybindingsProvider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  initialToolbarCaretState,
  insertMenuLabel,
  listStyleLabels,
  listStyleSteps,
  textStyleLabels,
  textStyleSteps,
  type ListStyle,
  type TextMenuStyle,
  type TextStyle,
  type ToolbarCaretStore,
} from "@/components/markdown/toolbar-state";
import { clientExtensions } from "@/extensions/registry.client";
import type { EditorModule } from "@/lib/extension-api";
import { formatBindingForDisplay } from "@/lib/shortcuts/binding";
import { cn } from "@/lib/utils";

export type MarkdownFormat =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "bold"
  | "italic"
  | "link"
  | "imageUpload"
  | "assetGroup"
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "blockquote"
  | "inlineCode"
  | "codeFence"
  | "table"
  | "region"
  | "horizontalRule"
  | "svgDrawing"
  | "htmlDrawing";

type MarkdownToolbarProps = {
  /** Applies a format to the editor; each format refocuses the editor itself. */
  onFormat: (format: MarkdownFormat) => void;
  /** Returns focus to the editor when a choice changes nothing. */
  onFocusEditor: () => void;
  /** The caret's line style (`toolbar-state.ts`); without it the menus show defaults. */
  caretStore?: ToolbarCaretStore;
  /** Loaded editor modules; their `toolbar` items join the Insert menu. */
  extensionModules?: readonly EditorModule[];
  onRunExtensionCommand?: (commandId: string) => void;
};

type Icon = ComponentType<{ className?: string }>;

const formatShortcutId: Partial<Record<MarkdownFormat, string>> = {
  heading1: "editor.heading1",
  heading2: "editor.heading2",
  heading3: "editor.heading3",
  bold: "editor.bold",
  italic: "editor.italic",
  link: "editor.link",
  inlineCode: "editor.inlineCode",
  bulletList: "editor.bulletList",
  orderedList: "editor.orderedList",
  taskList: "editor.taskToggle",
  blockquote: "editor.blockquote",
  codeFence: "editor.codeFence",
  region: "editor.region",
};

const textStyleIcons: Record<TextStyle, Icon> = {
  paragraph: Pilcrow,
  heading1: Heading1,
  heading2: Heading2,
  heading3: Heading3,
  heading4: Heading4,
  heading5: Heading5,
  heading6: Heading6,
  blockquote: Quote,
};

const textMenu: readonly TextMenuStyle[] = ["paragraph", "heading1", "heading2", "heading3", "blockquote"];

const listIcons: Record<ListStyle, Icon> = {
  bulletList: List,
  orderedList: ListOrdered,
  taskList: ListChecks,
};

const listMenu: readonly ListStyle[] = ["bulletList", "orderedList", "taskList"];

const insertMenu: ReadonlyArray<{ format: MarkdownFormat; label: string; icon: Icon }> = [
  { format: "imageUpload", label: "Image", icon: ImageIcon },
  { format: "assetGroup", label: "Asset group", icon: Grid2x2 },
  { format: "codeFence", label: "Code block", icon: SquareCode },
  { format: "table", label: "Table", icon: Table2 },
  { format: "svgDrawing", label: "SVG drawing", icon: ChartColumn },
  { format: "htmlDrawing", label: "HTML block", icon: PanelsTopLeft },
  { format: "region", label: "Region", icon: Braces },
  { format: "horizontalRule", label: "Divider", icon: Minus },
];

const extensionNames = new Map(clientExtensions.map((entry) => [entry.manifest.id, entry.manifest.name]));

const subscribeNever = () => () => {};
const getInitial = () => initialToolbarCaretState;

/**
 * The editor's formatting toolbar: one row at every width, as
 * `[Text v] [B] [I] [<>] [link] [List v] [+ Insert v]`. The Text and List
 * triggers name the caret line's style; below about 30rem of room they shrink
 * to their icons. Extension toolbar items join the Insert menu, grouped under
 * their extension's name, and run through the host's command path.
 */
export function MarkdownToolbar({
  onFormat,
  onFocusEditor,
  caretStore,
  extensionModules = [],
  onRunExtensionCommand,
}: MarkdownToolbarProps) {
  const { bindings, isMac, editorShortcutsEnabled } = useKeybindings();
  const caret = useSyncExternalStore(
    caretStore?.subscribe ?? subscribeNever,
    caretStore?.getSnapshot ?? getInitial,
    getInitial,
  );
  const toolbarRef = useRef<HTMLDivElement>(null);
  // A menu choice waits here until its menu has closed and handed focus
  // back (`ToolbarMenu`): run while the menu is open, the editor's focus
  // would be taken back by the menu and then lost when it unmounts.
  const pendingRef = useRef<(() => void) | null>(null);
  const choose = (action: () => void) => {
    pendingRef.current = action;
  };
  const takePending = () => {
    const action = pendingRef.current;
    pendingRef.current = null;
    return action;
  };

  const shortcutFor = (format: MarkdownFormat): string | undefined => {
    if (!editorShortcutsEnabled) return undefined;
    const id = formatShortcutId[format];
    const binding = id ? bindings[id] : undefined;
    return binding ? formatBindingForDisplay(binding, isMac) : undefined;
  };

  const runSteps = (steps: readonly MarkdownFormat[]) => {
    if (steps.length === 0) onFocusEditor();
    for (const step of steps) onFormat(step);
  };

  const extensionGroups = extensionModules
    .filter((editorModule) => editorModule.toolbar.length > 0)
    .map((editorModule) => ({
      id: editorModule.manifestId,
      name: extensionNames.get(editorModule.manifestId) ?? editorModule.manifestId,
      items: editorModule.toolbar,
    }));

  // A toolbar moves focus between its controls with the arrow keys; Tab
  // enters and leaves it (WAI-ARIA toolbar pattern, without roving tabindex).
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const controls = Array.from(toolbarRef.current?.querySelectorAll<HTMLElement>("[data-toolbar-control]") ?? []);
    const index = controls.indexOf(event.target as HTMLElement);
    if (index < 0) return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    controls[(index + step + controls.length) % controls.length]?.focus();
  };

  const TextIcon = textStyleIcons[caret.textStyle];
  const ListIcon = caret.listStyle ? listIcons[caret.listStyle] : List;
  const listLabel = caret.listStyle ? listStyleLabels[caret.listStyle] : "List";

  return (
    <div className="vault-editor-toolbar @container w-full min-w-0">
      <div
        ref={toolbarRef}
        role="toolbar"
        aria-label="Formatting"
        onKeyDown={moveFocus}
        className="flex min-w-0 flex-nowrap items-center gap-0.5 py-1"
      >
        <ToolbarMenu
          takePending={takePending}
          onFocusEditor={onFocusEditor}
          label={`Text style: ${textStyleLabels[caret.textStyle]}`}
          testId="toolbar-text"
          icon={TextIcon}
          text={textStyleLabels[caret.textStyle]}
          textClassName="w-[5.25rem]"
        >
            <DropdownMenuRadioGroup value={caret.textStyle}>
              {textMenu.map((style) => {
                const ItemIcon = textStyleIcons[style];
                return (
                  <ToolbarRadioItem
                    key={style}
                    value={style}
                    icon={ItemIcon}
                    label={textStyleLabels[style]}
                    shortcut={shortcutFor(style)}
                    onSelect={() => choose(() => runSteps(textStyleSteps(caret.textStyle, style, caret.multiLine)))}
                  />
                );
              })}
            </DropdownMenuRadioGroup>
        </ToolbarMenu>
        <ToolbarDivider />
        <ToolbarButton label="Bold" shortcut={shortcutFor("bold")} icon={Bold} onClick={() => onFormat("bold")} />
        <ToolbarButton label="Italic" shortcut={shortcutFor("italic")} icon={Italic} onClick={() => onFormat("italic")} />
        <ToolbarButton
          label="Inline code"
          shortcut={shortcutFor("inlineCode")}
          icon={Code}
          onClick={() => onFormat("inlineCode")}
        />
        <ToolbarButton label="Link" shortcut={shortcutFor("link")} icon={Link2} onClick={() => onFormat("link")} />
        <ToolbarDivider />
        <ToolbarMenu
          takePending={takePending}
          onFocusEditor={onFocusEditor}
          label={caret.listStyle ? `List: ${listLabel}` : "List"}
          testId="toolbar-list"
          icon={ListIcon}
          text={caret.listStyle ? listLabel.replace(/ list$/, "") : "List"}
          active={caret.listStyle !== null}
        >
            <DropdownMenuRadioGroup value={caret.listStyle}>
              {listMenu.map((style) => (
                <ToolbarRadioItem
                  key={style}
                  value={style}
                  icon={listIcons[style]}
                  label={listStyleLabels[style]}
                  shortcut={shortcutFor(style)}
                  onSelect={() => choose(() => runSteps(listStyleSteps(caret.listStyle, style)))}
                />
              ))}
            </DropdownMenuRadioGroup>
        </ToolbarMenu>
        <ToolbarMenu
          takePending={takePending}
          onFocusEditor={onFocusEditor}
          label="Insert"
          testId="toolbar-insert"
          icon={Plus}
          text="Insert"
          align="end"
        >
              <DropdownMenuGroup>
                {insertMenu.map((item) => (
                  <ToolbarMenuItem
                    key={item.format}
                    icon={item.icon}
                    label={item.label}
                    shortcut={shortcutFor(item.format)}
                    onSelect={() => choose(() => onFormat(item.format))}
                  />
                ))}
              </DropdownMenuGroup>
              {extensionGroups.map((group) => (
                <DropdownMenuGroup key={group.id}>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>{group.name}</DropdownMenuLabel>
                  {group.items.map((item) => (
                    <ToolbarMenuItem
                      key={item.command}
                      icon={item.icon}
                      label={insertMenuLabel(item.label)}
                      onSelect={() => choose(() => onRunExtensionCommand?.(item.command))}
                    />
                  ))}
                </DropdownMenuGroup>
              ))}
        </ToolbarMenu>
      </div>
    </div>
  );
}

/**
 * A toolbar dropdown. A choice is handed over through `takePending` and runs
 * once the menu has closed: then focus goes to the editor (every format
 * refocuses it, selection intact) instead of back to the trigger. Escape and
 * outside clicks have nothing pending and return focus as usual.
 */
function ToolbarMenu({
  label,
  testId,
  icon: TriggerIcon,
  text,
  textClassName,
  active = false,
  align = "start",
  takePending,
  onFocusEditor,
  children,
}: {
  label: string;
  testId: string;
  icon: Icon;
  text: string;
  textClassName?: string;
  active?: boolean;
  align?: "start" | "end";
  takePending: () => (() => void) | null;
  onFocusEditor: () => void;
  children: ReactNode;
}) {
  // Until when focus arriving on the trigger is passed on to the editor: a
  // touch close in Base UI can return focus to the trigger a moment after
  // the action has refocused the editor.
  const bounceUntilRef = useRef(0);
  const runPending = () => {
    const action = takePending();
    if (!action) return false;
    bounceUntilRef.current = performance.now() + 750;
    action();
    return true;
  };

  return (
    <DropdownMenu
      modal={false}
      onOpenChangeComplete={(open) => {
        // Should a close not consult `finalFocus`, the choice still runs.
        if (!open) runPending();
      }}
    >
      <DropdownMenuTrigger
        data-toolbar-control
        data-testid={testId}
        aria-label={label}
        title={label}
        onFocus={() => {
          if (performance.now() < bounceUntilRef.current) {
            bounceUntilRef.current = 0;
            onFocusEditor();
          }
        }}
        className={cn(
          "inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 data-popup-open:bg-accent data-popup-open:text-foreground",
          // Very narrow (a 320px phone): a tighter trigger, smaller chevron.
          "@max-[19rem]:gap-0 @max-[19rem]:px-1",
          active && "text-foreground",
        )}
      >
        <TriggerIcon className="size-4 shrink-0" />
        <span className={cn("hidden truncate text-left @[31rem]:inline", textClassName)}>{text}</span>
        <ChevronDown className="size-3 shrink-0 opacity-60 @max-[19rem]:size-2.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className="min-w-52 pointer-coarse:min-w-60"
        finalFocus={() => !runPending()}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Touch screens get thumb-sized rows (about 44px); mice keep the compact ones.
const menuRowClass = "gap-2.5 py-1.5 pointer-coarse:py-3 [&_svg]:text-muted-foreground";

function ToolbarMenuItem({
  icon: ItemIcon,
  label,
  shortcut,
  onSelect,
}: {
  icon: Icon;
  label: string;
  shortcut?: string;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem className={menuRowClass} onClick={onSelect}>
      <ItemIcon className="size-4" />
      <span>{label}</span>
      {shortcut ? <DropdownMenuShortcut className="pl-6 pointer-coarse:hidden">{shortcut}</DropdownMenuShortcut> : null}
    </DropdownMenuItem>
  );
}

function ToolbarRadioItem({
  value,
  icon: ItemIcon,
  label,
  shortcut,
  onSelect,
}: {
  value: string;
  icon: Icon;
  label: string;
  shortcut?: string;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuRadioItem value={value} closeOnClick className={menuRowClass} onClick={onSelect}>
      <ItemIcon className="size-4" />
      <span>{label}</span>
      {shortcut ? <DropdownMenuShortcut className="pl-6 pointer-coarse:hidden">{shortcut}</DropdownMenuShortcut> : null}
    </DropdownMenuRadioItem>
  );
}

function ToolbarDivider() {
  return <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border @max-[19rem]:hidden" />;
}

function ToolbarButton({
  label,
  shortcut,
  onClick,
  icon: ButtonIcon,
}: {
  label: string;
  shortcut?: string;
  onClick: () => void;
  icon: Icon;
}) {
  const title = shortcut ? `${label} (${shortcut})` : label;

  return (
    <button
      type="button"
      data-toolbar-control
      title={title}
      aria-label={label}
      // Keep the editor focused (and a phone's keyboard up): the format
      // applies to the selection it already has.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-muted-foreground @max-[19rem]:w-[1.875rem] transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
    >
      <ButtonIcon className="size-4" />
    </button>
  );
}
