import type { Metadata } from "next";
import { Suspense } from "react";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { Arrivals } from "@/components/home/arrivals";
import { Home } from "@/components/home/home";

export const metadata: Metadata = { title: "Home" };

export default async function DashboardPage() {
  const { userId } = await auth();
  if (!userId) redirect("/login");
  return (
    <>
      <Suspense><Arrivals /></Suspense>
      <Home userId={userId} />
    </>
  );
}
