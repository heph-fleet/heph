import { redirect } from "next/navigation";

export default async function MachinePassportDetailRedirectPage({
  params,
}: {
  params: Promise<{ machineId: string }>;
}) {
  const { machineId } = await params;
  redirect(`/passport/${encodeURIComponent(machineId)}`);
}
