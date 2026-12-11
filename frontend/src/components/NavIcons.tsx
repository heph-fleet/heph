import type { ReactNode } from "react";
import type { NavIconName } from "@/lib/navigation";

/** Header menu icons: one line weight, with one softly filled part. */
const ICONS: Record<NavIconName, ReactNode> = {
  bazaar: (
    <>
      <path d="M4 9h16v12H4V9Z" fill="currentColor" fillOpacity=".22" />
      <path d="M4 9h16v12H4V9ZM3 9l2-5.5h14L21 9M9.5 21v-6h5v6" />
    </>
  ),
  rules: (
    <>
      <path d="M5 3h14v18H5V3Z" fill="currentColor" fillOpacity=".22" />
      <path d="M8 8l1.3 1.3L11.5 7M8 15l1.3 1.3 2.2-2.3M14 8.5h2.5M14 15.5h2.5" />
    </>
  ),
  tiers: (
    <>
      <path d="M3 21h18M4.5 21v-5h4v5M10 21V11h4v10M15.5 21V6h4v15" />
      <path d="M15.5 6h4v15h-4V6Z" fill="currentColor" fillOpacity=".22" />
      <circle cx="17.5" cy="3" r="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  anamnesis: (
    <>
      <path d="M7 3h14v5H7V3Z" fill="currentColor" fillOpacity=".22" />
      <path d="M7 9.5h14v5H7v-5ZM7 16h14v5H7v-5ZM7 5.5H3.5v13H7M3.5 12H7" />
      <circle cx="10.5" cy="5.5" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="10.5" cy="12" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="10.5" cy="18.5" r="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  map: (
    <>
      <path d="M3 6l6-2.5 6 2.5 6-2.5V18l-6 2.5L9 18l-6 2.5V6ZM9 3.5V18M15 6v14.5" />
      <path d="M9 3.5L15 6v14.5L9 18V3.5Z" fill="currentColor" fillOpacity=".22" />
    </>
  ),
  passport: (
    <>
      <path d="M5 2.5h14v19H5v-19Z" fill="currentColor" fillOpacity=".22" />
      <circle cx="12" cy="10" r="3.5" />
      <path d="M8.5 17.5h7" />
      <circle cx="12" cy="10" r="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  fleet: (
    <>
      <path d="M3 3.5h8v7H3v-7ZM13 13.5h8v7h-8v-7ZM3 13.5h8v7H3v-7Z" />
      <path d="M13 3.5h8v7h-8v-7Z" fill="currentColor" fillOpacity=".22" />
      <circle cx="17" cy="7" r="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  simulator: (
    <>
      <path d="M5 7h14v9H5V7Z" fill="currentColor" fillOpacity=".22" />
      <path d="M5 7h14v9H5V7ZM12 7V4" />
      <circle cx="12" cy="3.2" r="1.1" fill="currentColor" stroke="none" />
      <path d="M10 10l4.5 1.5L10 13v-3Z" />
      <circle cx="8" cy="19" r="2" />
      <circle cx="16" cy="19" r="2" />
    </>
  ),
  token: (
    <>
      <path
        d="M12 2.5l8.2 4.750v9.5L12 21.5l-8.2-4.750v-9.5L12 2.5Z"
        fill="currentColor"
        fillOpacity=".22"
      />
      <path d="M9 8v8M15 8v8M9 12h6" />
    </>
  ),
  stake: (
    <>
      <path d="M12 3l9 4.5-9 4.5-9-4.5L12 3Z" fill="currentColor" fillOpacity=".22" />
      <path d="M3 12l9 4.5 9-4.5M3 16.5L12 21l9-4.5" />
    </>
  ),
  burn: (
    <>
      <path
        d="M12 2.5c1 4 6 6 6 11.5a6 6 0 0 1-12 0c0-2.5 1.2-4 2.5-5 .2 2 1 3 2 3.5C10 9 10.5 5.5 12 2.5Z"
        fill="currentColor"
        fillOpacity=".22"
      />
      <path d="M12 20a2.5 2.5 0 0 1-2.5-2.5c0-1.5 1.2-2.5 2.5-4 1.3 1.5 2.5 2.5 2.5 4A2.5 2.5 0 0 1 12 20Z" />
    </>
  ),
  docs: (
    <>
      <path d="M13 2.5l6 6h-6v-6Z" fill="currentColor" fillOpacity=".22" />
      <path d="M13 2.5H5v19h14v-13M8 13h8M8 17h5" />
    </>
  ),
  roadmap: (
    <>
      <path d="M5 21V4M5 12h9" />
      <path d="M5 4h11l-2.5 3 2.5 3H5V4Z" fill="currentColor" fillOpacity=".22" />
      <circle cx="17" cy="12" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="20.5" cy="12" r="1.1" fill="currentColor" stroke="none" />
      <path d="M2.5 21h8" />
    </>
  ),
  changelog: (
    <>
      <path d="M12 7v5l3.5 2M4 12a8 8 0 1 0 2.5-5.8M4 3.5v4h4" />
      <circle cx="12" cy="12" r="2" fill="currentColor" fillOpacity=".22" stroke="none" />
    </>
  ),
  stats: (
    <>
      <path d="M5 20V12h4v8H5Z" fill="currentColor" fillOpacity=".22" />
      <path d="M3 20h18M5 20v-8h4v8M10 20V6h4v14M15 20v-5h4v5" />
    </>
  ),
  legal: (
    <>
      <path d="M12 3v18M7 21h10M5 6h14M5 6l-3 7h6L5 6ZM19 6l-3 7h6l-3-7Z" />
      <path d="M2 13h6a3 3 0 0 1-6 0Z" fill="currentColor" fillOpacity=".22" />
      <path d="M16 13h6a3 3 0 0 1-6 0Z" fill="currentColor" fillOpacity=".22" />
    </>
  ),
  partners: (
    <>
      <path d="M7 4a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7Z" fill="currentColor" fillOpacity=".22" />
      <path d="M2 20a5 5 0 0 1 10 0M17 7.5a2.8 2.8 0 1 1 0 5.6M14.5 20a5 5 0 0 1 7.5-4.3" />
    </>
  ),
};

export function NavIcon({ name }: { name: NavIconName }) {
  return (
    <svg
      className="nav-icon"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICONS[name]}
    </svg>
  );
}
