/** Small line icons of the simulator panels. Drawn here, so no icon library is needed. */
const PATHS = {
  bolt: "M13 3 5 14h6l-1 7 8-11h-6l1-7Z",
  repeat: "M17 3l3 3-3 3M20 6H9a5 5 0 0 0-5 5M7 21l-3-3 3-3M4 18h11a5 5 0 0 0 5-5",
  pause: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM10 9v6M14 9v6",
  blocked: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM6 6l12 12",
  shield: "M12 3 5 6v5c0 5 3 8 7 10 4-2 7-5 7-10V6l-7-3ZM12 8v5M12 16v.5",
  box: "M12 3 4 7v10l8 4 8-4V7l-8-4ZM4 7l8 4 8-4M12 11v10",
  play: "M7 4l13 8-13 8V4Z",
  id: "M3 5h18v14H3V5ZM7 10h4M7 14h4M15 9h3v6h-3V9Z",
  layers: "M12 3 3 8l9 5 9-5-9-5ZM3 12l9 5 9-5M3 16l9 5 9-5",
  external: "M14 4h6v6M20 4l-9 9M19 14v6H4V5h6",
  follow: "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10ZM12 2v4M12 18v4M2 12h4M18 12h4",
  orbit: "M12 4l7 4v8l-7 4-7-4V8l7-4ZM5 8l7 4 7-4M12 12v8",
  top: "M5 5h14v14H5V5ZM9 9h6v6H9V9Z",
  expand: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
  shrink: "M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5",
  reset: "M4 12a8 8 0 1 0 3-6M4 4v5h5",
} as const;

export type SimIconName = keyof typeof PATHS;

/** Panel title icons: one line weight, with one softly filled part. */
const TITLE_ICONS = {
  control: (
    <>
      <path d="M4 15h16l1.5 5.5h-19L4 15Z" fill="currentColor" fillOpacity=".22" />
      <path d="M12 15V8.5" />
      <circle cx="12" cy="5.5" r="3" fill="currentColor" fillOpacity=".22" />
      <circle cx="7" cy="17.8" r="1.1" fill="currentColor" stroke="none" />
      <path d="M14.5 17.8h3" />
    </>
  ),
  status: (
    <>
      <path
        d="M5 7h14a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 19 20H5a1.5 1.5 0 0 1-1.5-1.5v-10A1.5 1.5 0 0 1 5 7Z"
        fill="currentColor"
        fillOpacity=".22"
      />
      <path d="M12 7V4" />
      <circle cx="12" cy="3.2" r="1.3" fill="currentColor" stroke="none" />
      <path d="M6.5 14h2.5l1.5-3.5 2.5 6.5 1.5-3h3M1.5 11.5v4M22.5 11.5v4" />
    </>
  ),
  activity: (
    <>
      <path d="M2 15h4l2.5-8 4 12 2.5-6.5 1.5 2.5h2" />
      <circle cx="19.5" cy="6" r="2" fill="currentColor" fillOpacity=".9" stroke="none" />
      <path d="M16.3 2.8a4.5 4.5 0 0 0 0 6.4" />
      <path d="M2.5 21.5h19" />
    </>
  ),
  memory: (
    <>
      <path d="M7 3h14v5H7V3Z" fill="currentColor" fillOpacity=".22" />
      <path d="M7 9.5h14v5H7v-5ZM7 16h14v5H7v-5Z" />
      <path d="M7 5.5H3.5v13H7M3.5 12H7" />
      <circle cx="10.5" cy="5.5" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="10.5" cy="12" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="10.5" cy="18.5" r="1.1" fill="currentColor" stroke="none" />
      <path d="M14.5 12h3M14.5 18.5h3M14.5 5.5h3" />
    </>
  ),
  log: (
    <>
      <path d="M5 2.5h14v19l-2.3-1.5-2.4 1.5-2.3-1.5-2.3 1.5-2.4-1.5L5 21.5v-19Z" />
      <path d="M8 7h8M8 10.5h5" />
      <path d="M13 13.5h4.5V18H13v-4.5Z" fill="currentColor" fillOpacity=".22" />
      <path d="M14.2 15.8l.9.9 1.6-1.8M8 15.8h2.5" />
    </>
  ),
  how: (
    <>
      <path d="M2.5 16.5h5v5h-5v-5ZM9.5 9.5h5v5h-5v-5Z" />
      <path d="M16.5 2.5h5v5h-5v-5Z" fill="currentColor" fillOpacity=".22" />
      <path d="M5 16.5V12h4.5M12 9.5V5h4.5" />
    </>
  ),
  act: (
    <>
      <path d="M10 10l11 4.4-4.7 1.7-1.7 4.7L10 10Z" fill="currentColor" fillOpacity=".22" />
      <path d="M16.3 16.1l4.2 4.2" />
      <path d="M7.2 12.8a4 4 0 1 1 5.6-5.6" />
      <path d="M4.7 15.3a7.5 7.5 0 1 1 10.6-10.6" />
    </>
  ),
  enforce: (
    <>
      <path d="M5.5 3h-3v18h3M18.5 3h3v18h-3" />
      <path d="M12 4.5l6 3.5v8l-6 3.5-6-3.5V8l6-3.5Z" fill="currentColor" fillOpacity=".22" />
      <path d="M9 12.2l2.2 2.2 4-4.4" />
    </>
  ),
  protect: (
    <>
      <path d="M12 2 3.5 5v6.5c0 5 3.5 8.5 8.5 10.5 5-2 8.5-5.5 8.5-10.5V5L12 2Z" />
      <path d="M8 10h8v6H8v-6Z" fill="currentColor" fillOpacity=".22" />
      <path d="M12 10V7.8" />
      <circle cx="12" cy="7" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="10.3" cy="12.7" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="13.7" cy="12.7" r="1.1" fill="currentColor" stroke="none" />
    </>
  ),
};

export type SimTitleIconName = keyof typeof TITLE_ICONS;

export function SimTitleIcon({ name, size = 18 }: { name: SimTitleIconName; size?: number }) {
  return (
    <svg
      className="sim-title-icon"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      {TITLE_ICONS[name]}
    </svg>
  );
}

/** The official X logo, the same shape as in the site header. */
export function XLogo({ size = 13 }: { size?: number }) {
  return (
    <svg
      className="sim-x-logo"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

export function SimIcon({ name }: { name: SimIconName }) {
  return (
    <svg
      className="sim-icon"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
