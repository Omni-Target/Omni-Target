import { redirect } from "next/navigation";

/** An older step. This address is kept for old links. */
export default function ConnectMetaPage() {
  redirect("/dashboard");
}
