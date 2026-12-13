import type { Metadata } from "next";
import { expertFirstName } from "@/modules/app/geio-input";
import { hasDatabase } from "@/lib/env";
import { getCurrentUser } from "@/modules/auth/session";
import { geioHeaderFor } from "@/modules/app/customer-home";
import { GeioScreen } from "./GeioScreen";

export const metadata: Metadata = {
  title: "GEIO",
  robots: { index: false, follow: false },
};

export default async function AppGeioPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; ask?: string }>;
}) {
  const { from, ask } = await searchParams;
  const back =
    typeof from === "string" && /^[a-z0-9]{1,12}$/.test(from)
      ? `/app/${from}`
      : "/app/home";
  const user = hasDatabase() ? await getCurrentUser().catch(() => null) : null;
  const header = await geioHeaderFor(user).catch(() => null);
  return (
    <GeioScreen
      back={back}
      expert={expertFirstName()}
      startWithExpert={ask === "expert"}
      header={header}
    />
  );
}
