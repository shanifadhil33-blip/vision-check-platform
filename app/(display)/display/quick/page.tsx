import type { Metadata } from "next";
import LandoltClient from "@/app/(display)/display/landolt/LandoltClient";
import { QUICK_PAGE_TITLE } from "@/lib/acuity/landoltWording";

export const metadata: Metadata = {
  title: QUICK_PAGE_TITLE,
};

/** The customer's test: the C test as crowded, both eyes, stopping at 6/5. */
export default function QuickPage() {
  return <LandoltClient audience="customer" />;
}
