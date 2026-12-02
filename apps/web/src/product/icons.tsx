const symbols = {
  overview: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.4" />
      <rect x="14" y="3" width="7" height="7" rx="1.4" />
      <rect x="3" y="14" width="7" height="7" rx="1.4" />
      <rect x="14" y="14" width="7" height="7" rx="1.4" />
    </>
  ),
  agents: (
    <>
      <rect x="3" y="6" width="18" height="14" rx="3" />
      <path d="M12 3v3m-5 6h1m8 0h1m-9 4h8" />
    </>
  ),
  apps: (
    <>
      <path d="m12 2 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 5 9 5 9-5" />
    </>
  ),
  work: (
    <>
      <rect x="3" y="6.5" width="18" height="14" rx="2" />
      <path d="M8 6.5v-2h8v2M3 12h18m-11 0v2h4v-2" />
    </>
  ),
  investigate: (
    <>
      <circle cx="10.2" cy="10.2" r="6.7" />
      <path d="m15.2 15.2 5.2 5.2m-14-10h2l1.4-2.5 1.6 4.5 1.1-2h1.8" />
    </>
  ),
  observe: (
    <>
      <path d="M2 13h4l3-8 5 15 3-10 2 3h3" />
    </>
  ),
  security: (
    <>
      <path d="M12 2.5 20 6v6c0 4.5-4 7.8-8 10-4-2.2-8-5.5-8-10V6l8-3.5Z" />
      <path d="m8.5 12.3 2.4 2.3 4.8-5" />
    </>
  ),
  book: (
    <>
      <path d="M3 4.5c3.5-.8 6-.2 9 1.8 3-2 5.5-2.6 9-1.8v14c-3.5-.8-6-.2-9 1.8-3-2-5.5-2.6-9-1.8v-14ZM12 6.3v14" />
    </>
  ),
  approve: (
    <>
      <rect x="4.2" y="4.7" width="15.6" height="16.5" rx="2.4" />
      <rect x="8.5" y="2.5" width="7" height="4" rx="1.2" />
      <path d="m8.6 13 2.3 2.3 4.8-5" />
    </>
  ),
  assistant: (
    <>
      <path d="m10.5 3 2.3 6.8 6.7 2.2-6.7 2.3-2.3 6.7-2.2-6.7L1.5 12l6.8-2.2L10.5 3ZM19.5 2l.9 2.7 2.6.8-2.6 1-.9 2.5-.9-2.5-2.5-1 2.5-.8.9-2.7Z" />
    </>
  ),
  settings: (
    <>
      <path d="m9 3-.6 2.5-2 .9-2.3-.7-2 3.5 1.8 1.8v2l-1.8 1.8 2 3.5 2.3-.7 2 .9L9 21h5l.6-2.5 2-.9 2.3.7 2-3.5-1.8-1.8v-2L21 9.2l-2-3.5-2.3.7-2-.9L14 3Z" />
      <circle cx="11.5" cy="12" r="3" />
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.7" />
      <path d="m16 16 5 5" />
    </>
  ),
  bell: (
    <>
      <path d="M5 17h14l-2-3V9a5 5 0 0 0-10 0v5l-2 3Zm5 3h4" />
    </>
  ),
  chev: (
    <>
      <path d="m9 5 7 7-7 7" />
    </>
  ),
  down: (
    <>
      <path d="m6 9 6 6 6-6" />
    </>
  ),
  back: (
    <>
      <path d="m14.5 5-7 7 7 7" />
    </>
  ),
  arrow: (
    <>
      <path d="M5 12h14m-5-5 5 5-5 5" />
    </>
  ),
  up: (
    <>
      <path d="M12 20V4m-7 7 7-7 7 7" />
    </>
  ),
  send: (
    <>
      <path d="m3 10 18-7-6.8 18-3.3-7.8L3 10Zm8 3 10-10" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 6v6l4 2" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M7 3v4m10-4v4M3 10h18" />
    </>
  ),
  alert: (
    <>
      <path d="m10.2 4.7-8 14a1.5 1.5 0 0 0 1.3 2.2h17a1.5 1.5 0 0 0 1.3-2.2l-8.1-14a2 2 0 0 0-3.5 0Z" />
      <path d="M12 9v5m0 2.5v.5" />
    </>
  ),
  signal: (
    <>
      <path d="M4 18v-3m5 3v-6m5 6V8m5 10V4" />
    </>
  ),
  trend: (
    <>
      <path d="m3 17 6-6 4 4 8-10m-6 0h6v6" />
    </>
  ),
  check: (
    <>
      <path d="m4.5 12 5 5L20 6.5" />
    </>
  ),
  checkcircle: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 2.5 2.5L16 9" />
    </>
  ),
  close: (
    <>
      <path d="m6 6 12 12M18 6 6 18" />
    </>
  ),
  expand: (
    <>
      <path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6" />
    </>
  ),
  min: (
    <>
      <path d="M4 12h16" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>
  ),
  connect: (
    <>
      <path d="m10 7 2-2a5 5 0 0 1 7 7l-2 2m-3 3-2 2a5 5 0 0 1-7-7l2-2m2 5 6-6" />
    </>
  ),
  external: (
    <>
      <path d="M14 3h7v7m0-7L10 14m-1-9H4v15h15v-5" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3" />
    </>
  ),
  grid: (
    <>
      <rect x="3" y="4" width="7" height="7" rx="1" />
      <rect x="14" y="4" width="7" height="7" rx="1" />
      <rect x="3" y="15" width="7" height="6" rx="1" />
      <rect x="14" y="15" width="7" height="6" rx="1" />
    </>
  ),
  list: (
    <>
      <path d="M8 6h13M8 12h13M8 18h13M3 6h1m-1 6h1m-1 6h1" />
    </>
  ),
  board: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16m6-16v16" />
    </>
  ),
  filter: (
    <>
      <path d="M3 6h9m4 0h5M3 12h3m4 0h11M3 18h11m4 0h3" />
      <circle cx="14" cy="6" r="2" />
      <circle cx="8" cy="12" r="2" />
      <circle cx="16" cy="18" r="2" />
    </>
  ),
  document: (
    <>
      <path d="M5 3h9l5 5v13H5V3Zm9 0v5h5M8 12h8m-8 4h6" />
    </>
  ),
  terminal: (
    <>
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m6 9 3 3-3 3m6 0h5" />
    </>
  ),
  layers: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M9 3v18" />
    </>
  ),
  workspace: (
    <>
      <path d="M3 20V5h12v15M15 9h6v11M6 9h1m3 0h1m-5 4h1m3 0h1" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9 9a3 3 0 0 1 6 0c0 2-3 2.2-3 5m0 2v1" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6m0-10v1" />
    </>
  ),
  logout: (
    <>
      <path d="M10 3H4v18h6m-1-9h12m-4-4 4 4-4 4" />
    </>
  ),
  play: (
    <>
      <path d="m7 4 13 8-13 8Z" />
    </>
  ),
  refresh: (
    <>
      <path d="M4 9a8 8 0 1 1-.1 6M4 3v6h6" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="5" rx="8" ry="3" />
      <path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0" />
    </>
  ),
  cloud: (
    <>
      <path d="M7 18a5 5 0 0 1-1-10 7 7 0 0 1 13-1 5.5 5.5 0 0 1-1 11H7Z" />
    </>
  ),
  flag: (
    <>
      <path d="M5 21V3c4-3 8 3 14 0v10c-6 3-10-3-14 0" />
    </>
  ),
  flask: (
    <>
      <path d="M8 3h8m-6 0v6l-6 10a1.5 1.5 0 0 0 1.3 2h13.4a1.5 1.5 0 0 0 1.3-2L14 9V3M8 15h8" />
    </>
  ),
  pulse: (
    <>
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="M4 12h4l2-4 3 8 2-4h5" />
    </>
  ),
};

export type IconName = keyof typeof symbols;

export function Icon({ name, size = 19 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="ico"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {symbols[name]}
    </svg>
  );
}

export function ProductMark() {
  return (
    <svg
      width="39"
      height="39"
      viewBox="0 0 40 40"
      aria-hidden="true"
      fill="none"
    >
      <path d="M5 30 15.8 10.5h9.8L14.8 30H5Z" fill="currentColor" />
      <path d="m19 29.8 5.4-9.7 10.6 9.7H19Z" fill="currentColor" />
      <path
        d="m26.7 8.8 8.8 0-6.1 10.9-5.6-5.1 2.9-5.8Z"
        fill="currentColor"
        opacity=".66"
      />
    </svg>
  );
}
