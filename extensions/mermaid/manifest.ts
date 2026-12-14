import { defineManifest } from "@/lib/extension-api";

export default defineManifest({
  id: "vault.mermaid",
  name: "Mermaid diagrams",
  version: 1,
  category: "editor",
  description:
    "Insert flowcharts, sequence diagrams and other Mermaid diagrams from the menus. Diagrams already in a document draw for every reader, with this on or off.",
  defaultEnabled: false,
  permissions: [],
  syntax: { fences: ["mermaid"] },
  commands: [
    { id: "vault.mermaid.insert", label: "Insert diagram", inserts: true, description: "Insert a Mermaid flowchart to edit." },
  ],
  slashCommands: [
    {
      id: "vault.mermaid.slash",
      label: "diagram",
      title: "Diagram",
      keywords: "mermaid flowchart sequence chart graph gantt",
      run: { command: "vault.mermaid.insert" },
    },
  ],
});
