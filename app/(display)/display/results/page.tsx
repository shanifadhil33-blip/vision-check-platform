import type { Metadata } from "next";
import ResultsClient from "./ResultsClient";

export const metadata: Metadata = {
  title: "Test results",
  robots: { index: false, follow: false },
};

export default function ResultsPage() {
  return <ResultsClient />;
}
