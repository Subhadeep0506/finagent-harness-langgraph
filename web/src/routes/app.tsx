import { createFileRoute } from "@tanstack/react-router";

import { Workspace } from "@/components/workspace/Workspace";

export const Route = createFileRoute("/app")({
  head: () => ({
    meta: [
      { title: "Workspace — Provenance" },
      {
        name: "description",
        content:
          "Ask questions about SEC filings and inspect the SQL rows, footnotes and math behind every number.",
      },
      { property: "og:title", content: "Workspace — Provenance" },
      {
        property: "og:description",
        content:
          "Ask questions about SEC filings and inspect the SQL rows, footnotes and math behind every number.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AppRoute,
});

function AppRoute() {
  return <Workspace />;
}
