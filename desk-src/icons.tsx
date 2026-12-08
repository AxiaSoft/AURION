import React from "react";

export type IconName =
  | "grid" | "pulse" | "spark" | "code" | "shield" | "bolt" | "layers"
  | "term" | "book" | "key" | "gear" | "info" | "flask" | "user"
  | "bell" | "cal" | "bellOff" | "eye" | "eyeOff" | "refresh" | "chart"
  | "search" | "clipboard" | "wrench" | "building" | "check" | "hourglass"
  | "close" | "power" | "chevron" | "back" | "heart" | "lock" | "headset"
  | "megaphone" | "phone" | "mail" | "send" | "star" | "minus" | "sad"
  | "sun" | "moon" | "themeAuto" | "volume" | "volumeOff" | "play" | "plus"
  | "flag" | "smile" | "frown" | "target" | "download" | "box" | "menu";

export const ICON_PATHS: Record<IconName, React.ReactNode> = {
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  pulse: <polyline points="3,14 8,14 10,6 14,18 16,10 21,10" />,
  spark: <path d="M12 3l1.6 5.2L19 10l-5.4 1.8L12 17l-1.6-5.2L5 10l5.4-1.8z" />,
  code: (
    <>
      <polyline points="8,8 4,12 8,16" />
      <polyline points="16,8 20,12 16,16" />
      <line x1="13" y1="6" x2="11" y2="18" />
    </>
  ),
  shield: <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />,
  bolt: <polygon points="13,2 4,14 11,14 11,22 20,10 13,10" />,
  layers: (
    <>
      <polygon points="12,3 21,8 12,13 3,8" />
      <polyline points="3,13 12,18 21,13" />
      <polyline points="3,17 12,22 21,17" />
    </>
  ),
  term: (
    <>
      <polyline points="5,8 10,12 5,16" />
      <line x1="12" y1="17" x2="19" y2="17" />
    </>
  ),
  book: (
    <>
      <path d="M4 5h7a3 3 0 013 3v12H7a3 3 0 00-3 3z" />
      <path d="M20 5h-7a3 3 0 00-3 3v12h7a3 3 0 013 3z" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="M10.9 12.1 21 2" />
      <path d="m15 8 3 3" />
      <path d="m18 5 3 3" />
    </>
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </>
  ),
  flask: (
    <>
      <path d="M9 3h6" />
      <path d="M10 3v5a6 6 0 00-3 5.2V19a1 1 0 001 1h8a1 1 0 001-1v-5.8A6 6 0 0014 8V3" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.2" />
      <path d="M5 19c1.4-3.2 3.8-5 7-5s5.6 1.8 7 5" />
    </>
  ),
  bell: (
    <>
      <path d="M18 16V11a6 6 0 10-12 0v5l-1.6 2.2a.6.6 0 00.5.95h14.2a.6.6 0 00.5-.95z" />
      <path d="M10 21.5a2.2 2.2 0 004 0" />
    </>
  ),
  cal: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18" />
      <path d="M8 3v4M16 3v4" />
      <circle cx="8.5" cy="14.5" r="1.2" />
      <circle cx="15.5" cy="14.5" r="1.2" />
      <circle cx="12" cy="17.5" r="1.2" />
    </>
  ),
  bellOff: (
    <>
      <path d="M18 16V11a6 6 0 00-8.3-5.5" />
      <path d="M6.3 7.7A6 6 0 006 11v5l-1.6 2.2a.6.6 0 00.5.95h12.3" />
      <path d="M10 21.5a2.2 2.2 0 004 0" />
      <line x1="3" y1="3" x2="21" y2="21" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M10.6 6a9.8 9.8 0 011.4-.1c6 0 9.5 6.1 9.5 6.1a17 17 0 01-2.8 3.5" />
      <path d="M6.3 7.8A16.7 16.7 0 002.5 12S6 18.1 12 18.1a9.4 9.4 0 004-.85" />
      <path d="M9.9 9.9a3 3 0 004.2 4.2" />
      <line x1="3" y1="3" x2="21" y2="21" />
    </>
  ),
  refresh: (
    <>
      <path d="M20.5 12a8.5 8.5 0 11-2.6-6.1" />
      <polyline points="20.5,3.5 20.5,8 16,8" />
    </>
  ),
  chart: (
    <>
      <line x1="4" y1="20" x2="20" y2="20" />
      <rect x="6" y="12" width="3.2" height="6" rx="1" />
      <rect x="11.4" y="8" width="3.2" height="10" rx="1" />
      <rect x="16.8" y="4.5" width="3.2" height="13.5" rx="1" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <line x1="15.8" y1="15.8" x2="20.5" y2="20.5" />
    </>
  ),
  clipboard: (
    <>
      <rect x="5" y="4.5" width="14" height="17" rx="2" />
      <path d="M9 4.5a1.5 1.5 0 011.5-1.5h3A1.5 1.5 0 0115 4.5v1H9z" />
      <line x1="9" y1="11" x2="15" y2="11" />
      <line x1="9" y1="15" x2="13.5" y2="15" />
    </>
  ),
  wrench: (
    <path d="M14.8 6.2a4.6 4.6 0 00-6 6L4 17l3 3 4.8-4.8a4.6 4.6 0 006-6l-2.6 2.6-2.4-.6-.6-2.4z" />
  ),
  building: (
    <>
      <path d="M4 21V6a2 2 0 012-2h7a2 2 0 012 2v15" />
      <path d="M15 10h3a2 2 0 012 2v9" />
      <line x1="2.5" y1="21" x2="21.5" y2="21" />
      <path d="M8 8h3M8 12h3M8 16h3" />
    </>
  ),
  check: <polyline points="4.5,12.5 9.5,17.5 19.5,6.5" />,
  hourglass: (
    <>
      <path d="M7 3h10" />
      <path d="M7 21h10" />
      <path d="M7 3v3.2c0 1 .4 1.9 1.1 2.6L12 12l-3.9 3.2A3.6 3.6 0 007 17.8V21" />
      <path d="M17 3v3.2c0 1-.4 1.9-1.1 2.6L12 12l3.9 3.2c.7.7 1.1 1.6 1.1 2.6V21" />
    </>
  ),
  close: (
    <>
      <line x1="6" y1="6" x2="18" y2="18" />
      <line x1="18" y1="6" x2="6" y2="18" />
    </>
  ),
  power: (
    <>
      <path d="M7.1 6.6a7.5 7.5 0 109.8 0" />
      <line x1="12" y1="3" x2="12" y2="11.5" />
    </>
  ),
  chevron: <polyline points="6,9.5 12,15.5 18,9.5" />,
  back: (
    <>
      <line x1="20" y1="12" x2="5" y2="12" />
      <polyline points="11,6 5,12 11,18" />
    </>
  ),
  heart: (
    <path d="M12 20s-7.5-4.4-7.5-9.4A4.1 4.1 0 0112 8.2a4.1 4.1 0 017.5 2.4c0 5-7.5 9.4-7.5 9.4z" />
  ),
  lock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
      <path d="M8 10.5V7.8a4 4 0 018 0v2.7" />
    </>
  ),
  headset: (
    <>
      <path d="M4.5 14v-2a7.5 7.5 0 0115 0v2" />
      <rect x="2.8" y="13.5" width="4" height="6" rx="1.6" />
      <rect x="17.2" y="13.5" width="4" height="6" rx="1.6" />
      <path d="M19.2 19.5a3.4 3.4 0 01-3.4 2.3H13" />
    </>
  ),
  megaphone: (
    <>
      <path d="M4 10v4a1.6 1.6 0 001.6 1.6H7l3.6 3.2a.8.8 0 001.4-.6V5.8a.8.8 0 00-1.4-.6L7 8.4H5.6A1.6 1.6 0 004 10z" />
      <path d="M16.5 9a4 4 0 010 6" />
      <path d="M19 6.5a7.5 7.5 0 010 11" />
    </>
  ),
  phone: (
    <path d="M7.6 3.5h-3A1.6 1.6 0 003 5.2 16.4 16.4 0 0018.8 21a1.6 1.6 0 001.7-1.6v-3a1.1 1.1 0 00-.95-1.1l-3-.45a1.1 1.1 0 00-1 .4l-1.2 1.4a12.6 12.6 0 01-5.1-5.1l1.4-1.2a1.1 1.1 0 00.4-1l-.45-3a1.1 1.1 0 00-1.1-.95z" />
  ),
  mail: (
    <>
      <rect x="3" y="5.5" width="18" height="13" rx="2" />
      <polyline points="3.6,6.8 12,13 20.4,6.8" />
    </>
  ),
  send: (
    <>
      <path d="M21 3.5L10.8 13.7" />
      <path d="M21 3.5l-6.6 17.3-3.6-7.1-7.1-3.6z" />
    </>
  ),
  star: (
    <polygon points="12,3.6 14.4,9 20.2,9.6 15.8,13.5 17.1,19.2 12,16.2 6.9,19.2 8.2,13.5 3.8,9.6 9.6,9" />
  ),
  minus: <line x1="5.5" y1="12" x2="18.5" y2="12" />,
  sad: (
    <>
      <line x1="9" y1="9" x2="9" y2="11.2" />
      <line x1="15" y1="9" x2="15" y2="11.2" />
      <path d="M7.8 17c1-2.1 2.4-3.1 4.2-3.1s3.2 1 4.2 3.1" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4.2" />
      <line x1="12" y1="2.4" x2="12" y2="5" />
      <line x1="12" y1="19" x2="12" y2="21.6" />
      <line x1="2.4" y1="12" x2="5" y2="12" />
      <line x1="19" y1="12" x2="21.6" y2="12" />
      <line x1="5.2" y1="5.2" x2="7" y2="7" />
      <line x1="17" y1="17" x2="18.8" y2="18.8" />
      <line x1="18.8" y1="5.2" x2="17" y2="7" />
      <line x1="7" y1="17" x2="5.2" y2="18.8" />
    </>
  ),
  moon: <path d="M20.2 14.3A8.4 8.4 0 0 1 9.7 3.8a8.4 8.4 0 1 0 10.5 10.5z" />,
  themeAuto: (
    <>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 3.6a8.4 8.4 0 0 1 0 16.8z" fill="currentColor" stroke="none" />
    </>
  ),
  volume: (
    <>
      <path d="M4 9.5h3.2L12 5.6v12.8L7.2 14.5H4z" />
      <path d="M16 9.2a4 4 0 0 1 0 5.6" />
      <path d="M18.4 6.6a7.5 7.5 0 0 1 0 10.8" />
    </>
  ),
  volumeOff: (
    <>
      <path d="M4 9.5h3.2L12 5.6v12.8L7.2 14.5H4z" />
      <line x1="16.5" y1="9.5" x2="21" y2="14.5" />
      <line x1="21" y1="9.5" x2="16.5" y2="14.5" />
    </>
  ),
  play: <path d="M8 5.6 18 12 8 18.4z" />,
  plus: (
    <>
      <line x1="12" y1="5.5" x2="12" y2="18.5" />
      <line x1="5.5" y1="12" x2="18.5" y2="12" />
    </>
  ),
  flag: (
    <>
      <path d="M6 21V4" />
      <path d="M6 4.5h11l-2.2 3.6L17 11.7H6" />
    </>
  ),
  smile: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.2 14.2a4.6 4.6 0 007.6 0" />
      <line x1="9" y1="9.5" x2="9" y2="10" />
      <line x1="15" y1="9.5" x2="15" y2="10" />
    </>
  ),
  frown: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.2 15.8a4.6 4.6 0 017.6 0" />
      <line x1="9" y1="9.5" x2="9" y2="10" />
      <line x1="15" y1="9.5" x2="15" y2="10" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="7.2" />
      <line x1="12" y1="1.8" x2="12" y2="5.2" />
      <line x1="12" y1="18.8" x2="12" y2="22.2" />
      <line x1="1.8" y1="12" x2="5.2" y2="12" />
      <line x1="18.8" y1="12" x2="22.2" y2="12" />
      <circle cx="12" cy="12" r="1.6" />
    </>
  ),
  download: (
    <>
      <path d="M12 3.5v11" />
      <polyline points="7.5,10 12,14.5 16.5,10" />
      <path d="M4.5 17.5v1.5a2 2 0 002 2h11a2 2 0 002-2v-1.5" />
    </>
  ),
  box: (
    <>
      <polygon points="12,3 20.5,7.5 12,12 3.5,7.5" />
      <polyline points="3.5,7.5 3.5,16.5 12,21 20.5,16.5 20.5,7.5" />
      <line x1="12" y1="12" x2="12" y2="21" />
    </>
  ),
  menu: (
    <>
      <line x1="4" y1="7" x2="20" y2="7" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="4" y1="17" x2="20" y2="17" />
    </>
  ),
};

/**
 * Icon for passing into glisse `icon={glisseIcon("...")}` props:
 * NO width/height attributes so glisse controls scale it natively.
 */
export function glisseIcon(name: IconName): React.ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICON_PATHS[name]}
    </svg>
  );
}

/**
 * Inline icon component with optional className / size for prose & badges.
 */
export function Icon({
  name,
  className,
  size = "1em",
}: {
  name: IconName;
  className?: string;
  size?: number | string;
}): React.ReactElement {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICON_PATHS[name]}
    </svg>
  );
}
