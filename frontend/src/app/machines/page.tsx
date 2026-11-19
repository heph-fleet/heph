import { redirect } from "next/navigation";

export default async function MachinePassportRedirectPage({
  searchParams,
}: {
  searchParams?: Promise<{ id?: string | string[] }>;
}) {
  const sp = searchParams ? await searchParams : {};
  const id = Array.isArray(sp.id) ? sp.id[0] : sp.id;
  if (id && typeof id === "string" && id.trim()) {
    redirect(`/passport/${encodeURIComponent(id.trim())}`);
  }
  redirect("/passport");
}
