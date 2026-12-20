import { MarketsIndex } from "@/components/markets-index";
import { Suspense } from "react";
import { PageLoading } from "@/components/eros-loader";
export const metadata = { title: "Markets" };
export default function Page() {
  return <Suspense fallback={<PageLoading title="Loading markets" />}><MarketsIndex /></Suspense>;
}
