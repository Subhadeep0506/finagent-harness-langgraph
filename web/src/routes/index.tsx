import { createFileRoute } from "@tanstack/react-router";

import { LandingPage } from "@/components/landing/LandingPage";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Provenance — SEC research agent" },
      {
        name: "description",
        content:
          "Query SEC filings in plain English and inspect the SQL rows, footnotes, and Python math behind every answer.",
      },
      { property: "og:title", content: "Provenance — SEC research agent" },
      {
        property: "og:description",
        content:
          "Query SEC filings in plain English and inspect the SQL rows, footnotes, and Python math behind every answer.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  return <LandingPage />;
}
