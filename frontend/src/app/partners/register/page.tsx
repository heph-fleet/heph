import type { Metadata } from "next";
import { PartnerRegister } from "@/components/partners/PartnerRegister";

export const metadata: Metadata = {
  title: "Register your machine · HEPH Testing Partners",
  description: "Create a capped machine account and register its Machine Passport.",
};

export default function PartnerRegisterPage() {
  return <PartnerRegister />;
}
