import { Workflow } from "lucide-react";

import { defineEditor } from "@/lib/extension-api";

import manifest from "./manifest";

export const STARTER = "```mermaid\nflowchart LR\n  A[Idea] --> B{Worth it?}\n  B -->|yes| C[Build it]\n  B -->|no| D[Let it go]\n```";

export default defineEditor(manifest, {
  commands: {
    "vault.mermaid.insert": (editor) => editor.insertBlock(STARTER),
  },
  toolbar: [{ command: "vault.mermaid.insert", label: "Insert diagram", icon: Workflow }],
});
