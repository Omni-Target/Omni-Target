import { redirect } from "next/navigation";

/** The first look at a shop happens on Home. This address is kept for older links and signed-in tabs. */
export default function AuditPage() {
  redirect("/dashboard");
}
