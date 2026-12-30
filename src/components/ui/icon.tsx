import * as React from "react";

/**
 * The approved Phase 7 drawings (Claude Design, file 00): 24 px line icons, 32 px glyphs for Meta's gate and a product's role, and
 * the goal and empty-shelf pictures. Icons take the colour of the text they stand in; the others carry the brand's own colours.
 * They are decoration unless a label is given: the words beside them say the same.
 */
const ICONS = {
  "arrow-left": <><path d="m12 19-7-7 7-7" /><path d="M19 12H5" /></>,
  "arrow-right": <><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></>,
  "arrow-up-right": <><path d="M7 7h10v10" /><path d="M7 17 17 7" /></>,
  "ban": <><circle cx="12" cy="12" r="10" /><path d="M4.929 4.929 19.07 19.071" /></>,
  "calendar": <><path d="M8 2v3" /><path d="M16 2v3" /><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18" /></>,
  "check": <><path d="M20 6 9 17l-5-5" /></>,
  "chevron-down": <><path d="m6 9 6 6 6-6" /></>,
  "chevron-left": <><path d="m15 18-6-6 6-6" /></>,
  "chevron-right": <><path d="m9 18 6-6-6-6" /></>,
  "circle-check": <><circle cx="12" cy="12" r="10" /><path d="m16 9-5.5 5.5L8 12" /></>,
  "circle-dashed": <><path d="M10.1 2.182a10 10 0 0 1 3.8 0" /><path d="M13.9 21.818a10 10 0 0 1-3.8 0" /><path d="M17.609 3.721a10 10 0 0 1 2.69 2.7" /><path d="M2.182 13.9a10 10 0 0 1 0-3.8" /><path d="M20.279 17.609a10 10 0 0 1-2.7 2.69" /><path d="M21.818 10.1a10 10 0 0 1 0 3.8" /><path d="M3.721 6.391a10 10 0 0 1 2.7-2.69" /><path d="M6.391 20.279a10 10 0 0 1-2.69-2.7" /></>,
  "question": <><circle cx="12" cy="12" r="10" /><path d="M9 9.5a3 2.5 0 0 1 6 0c0 2-2 2-3 3.5" /><path d="M12 17h.01" /></>,
  "clock": <><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></>,
  "coins": <><path d="M13.744 17.736a6 6 0 1 1-7.48-7.48" /><path d="M15 6h1v4" /><path d="m6.134 14.768.866-.5 2 3.464" /><circle cx="16" cy="8" r="6" /></>,
  "copy": <><rect width="14" height="14" x="8" y="8" rx="2" ry="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" /></>,
  "download": <><path d="M12 15V3" /><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m7 10 5 5 5-5" /></>,
  "ellipsis": <><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /><circle cx="5" cy="12" r="1" /></>,
  "eye": <><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" /><circle cx="12" cy="12" r="3" /></>,
  "files": <><path d="M15 2h-4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8" /><path d="M16.706 2.706A2.4 2.4 0 0 0 15 2v5a1 1 0 0 0 1 1h5a2.4 2.4 0 0 0-.706-1.706z" /><path d="M5 7a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8a2 2 0 0 0 1.732-1" /></>,
  "house": <><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" /><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></>,
  "image": <><rect width="18" height="18" x="3" y="3" rx="2" ry="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" /></>,
  "info": <><circle cx="12" cy="12" r="10" /><path d="M12 16v-4" /><path d="M12 8h.01" /></>,
  "lock": <><rect width="18" height="11" x="3" y="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>,
  "log-out": <><path d="m16 17 5-5-5-5" /><path d="M21 12H9" /><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /></>,
  "map-pin": <><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0" /><circle cx="12" cy="10" r="3" /></>,
  "menu": <><path d="M4 5h16" /><path d="M4 12h16" /><path d="M4 19h16" /></>,
  "message": <><path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z" /><path d="M7 11h10" /><path d="M7 15h6" /><path d="M7 7h8" /></>,
  "package": <><path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z" /><path d="M12 22V12" /><polyline points="3.29 7 12 12 20.71 7" /><path d="m7.5 4.27 9 5.15" /></>,
  "pen-line": <><path d="M13 21h8" /><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" /></>,
  "pencil": <><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" /><path d="m15 5 4 4" /></>,
  "plus": <><path d="M5 12h14" /><path d="M12 5v14" /></>,
  "printer": <><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6" /><rect x="6" y="14" width="12" height="8" rx="1" /></>,
  "refresh": <><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /><path d="M8 16H3v5" /></>,
  "repeat": <><path d="m17 2 4 4-4 4" /><path d="M3 11v-1a4 4 0 0 1 4-4h14" /><path d="m7 22-4-4 4-4" /><path d="M21 13v1a4 4 0 0 1-4 4H3" /></>,
  "search": <><path d="m21 21-4.34-4.34" /><circle cx="11" cy="11" r="8" /></>,
  "settings": <><path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" /><circle cx="12" cy="12" r="3" /></>,
  "square": <><rect width="14" height="14" x="5" y="5" rx="2"/></>,
  "store": <><path d="M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5" /><path d="M17.774 10.31a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244" /><path d="M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05" /></>,
  "trash": <><path d="M10 11v6" /><path d="M14 11v6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M3 6h18" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></>,
  "truck": <><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2" /><path d="M15 18H9" /><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14" /><circle cx="17" cy="18" r="2" /><circle cx="7" cy="18" r="2" /></>,
  "undo": <><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11" /></>,
  "upload": <><path d="M12 3v12" /><path d="m17 8-5-5-5 5" /><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /></>,
  "users": <><path d="M14 22v-1a3 3 0 0 0-3-3H5a3 3 0 0 0-3 3v1" /><path d="M22 16v-1a3 3 0 0 0-3-3h-4" /><circle cx="16" cy="5" r="3" /><circle cx="8" cy="11" r="3" /></>,
  "video": <><path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5" /><rect x="2" y="6" width="14" height="12" rx="2" /></>,
  "wallet": <><path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" /><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" /></>,
  "x": <><path d="M18 6 6 18" /><path d="m6 6 12 12" /></>,
  "caution": <><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></>,
  "compass": <><circle cx="12" cy="12" r="8.5"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/></>,
  "text": <><path d="M6 3h9l4 4v14H6z"/><path d="M9.5 11h6M9.5 15h6"/></>,
  "panel": <><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></>,
  "sliders": <><path d="M3 7h10M19 7h2M3 17h2M11 17h10"/><circle cx="16" cy="7" r="2.6"/><circle cx="8" cy="17" r="2.6"/></>,
  "mail": <><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M4 7.5l8 6 8-6"/></>,
  "plug": <><path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/></>,
  "user": <><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/></>,
  "play": <><path d="M8 5.5v13l10.5-6.5z"/></>,
  "tag": <><path d="M3.5 11.5v-7a1 1 0 0 1 1-1h7l9 9a1.5 1.5 0 0 1 0 2l-6 6a1.5 1.5 0 0 1-2 0z"/><path d="M8 8v.01"/></>,
  "target": <><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4"/><path d="M12 12v.01"/></>,
  "bars": <><path d="M5 20v-8M12 20V5M19 20v-5"/></>,
  "shield": <><path d="M12 3l7.5 2.8v5.7c0 4.6-3.2 7.6-7.5 9.5-4.3-1.9-7.5-4.9-7.5-9.5V5.8z"/></>,
  "arch": <><path d="M5.5 20.5V11a6.5 6.5 0 0 1 13 0v9.5M3 20.5h18"/><path d="M12 17v.01"/></>,
  "gate": <><path d="M5 21V8M3 21h4M5 9l15-4.5M12 7v0"/><circle cx="5" cy="9" r="1.5"/></>,
  "sort": <><path d="M7 5v14M4 16l3 3 3-3M17 19V5M14 8l3-3 3 3"/></>,
  "book": <><path d="M12 6.5C10 5 7 4.5 3.5 5v13.5c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5V20"/></>,
  "shop": <><path d="M4 9.5V20h16V9.5M3 9.5L5 4h14l2 5.5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z"/><path d="M10 20v-5h4v5"/></>,
  "key": <><circle cx="8" cy="15.5" r="4.5"/><path d="M11.5 12L20 3.5M16.5 7l3 3"/></>,
  "flag": <><path d="M5 21V4M5 4.5c5-2.5 8 2.5 14 0v9c-6 2.5-9-2.5-14 0"/></>,
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 20, strokeWidth = 2, className }: { name: IconName; size?: number; strokeWidth?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className ? `shrink-0 ${className}` : "shrink-0"}>
      {ICONS[name]}
    </svg>
  );
}

const GLYPHS = {
  "gate/open": <><path d="M7 28V13M3 28h8" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><circle cx="7" cy="13" r="2.4" fill="#080A12"/><path d="M7 13L20 3.5M17 28h12" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></>,
  "gate/conditions": <><path d="M7 28V13M3 28h8" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><circle cx="7" cy="13" r="2.4" fill="#080A12"/><path d="M7 13L25 5M19 8v5M17 28h12" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><rect x="15.5" y="13" width="7" height="7" rx="1.5" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></>,
  "gate/question": <><path d="M7 28V13M3 28h8" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><circle cx="7" cy="13" r="2.4" fill="#080A12"/><path d="M7 13h4M25 13h4M17 28h12" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><path d="M15 10.2a3 3 0 1 1 4.3 2.7c-.9.5-1.3 1-1.3 2" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><circle cx="18" cy="18.6" r="1.3" fill="#080A12"/></>,
  "gate/closed": <><path d="M7 28V13M3 28h8" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><circle cx="7" cy="13" r="2.4" fill="#080A12"/><path d="M7 13h22M29 13v15M25 28h4M13.5 10v6M18.5 10v6M23.5 10v6" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></>,
  "gate/unchecked": <><path d="M7 28V13M3 28h8" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><circle cx="7" cy="13" r="2.4" fill="#080A12"/><path d="M12 13h2M17 13h2M22 13h2M27 13h1M17 28h12" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></>,
  "gate/unavailable": <><path d="M7 28V13M3 28h8" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><circle cx="7" cy="13" r="2.4" fill="#080A12"/><path d="M7 13h5M24 13h5M15.5 10.5l5 5M20.5 10.5l-5 5M17 28h12" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></>,
  "role/gateway": <><path d="M7 28V14a9 9 0 0 1 18 0v14M3 28h26" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><circle cx="16" cy="22" r="3.2" fill="#080A12"/></>,
  "role/both": <><path d="M7 28V14a9 9 0 0 1 18 0v14M3 28h26" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><circle cx="12.6" cy="22.5" r="2.5" fill="#080A12"/><circle cx="19.6" cy="22.5" r="2.5" fill="#080A12"/></>,
  "role/repeat": <><path d="M26.5 12A11 11 0 1 0 27 18.5M27 5v7h-7" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><circle cx="16" cy="16" r="3.2" fill="#080A12"/></>,
  "role/new": <><path d="M7 28V14a9 9 0 0 1 18 0v14M3 28h26M16 16.5v7M12.5 20h7" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></>,
  "role/few": <><path d="M7 28v-3M7 21v-3M7.4 13.2a9 9 0 0 1 2-4M13 5.8a9 9 0 0 1 3-.8M19.5 5.8a9 9 0 0 1 3.2 2.4M24.6 12.5q.4 1 .4 2.5M25 18.5v3M25 25v3M3 28h26" stroke="#080A12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><circle cx="16" cy="22" r="2.2" fill="#080A12"/></>,
} as const;

export type GlyphName = keyof typeof GLYPHS;

export function Glyph({ name, size = 32, label, className }: { name: GlyphName; size?: number; label?: string; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} className={className ? `shrink-0 ${className}` : "shrink-0"}>
      {GLYPHS[name]}
    </svg>
  );
}

const GOALS = {
  "sales": <><path d="M136 104V56a26 26 0 0 1 52 0v48z" fill="#FFFFFF"/><path d="M136 104V56a26 26 0 0 1 52 0v48" stroke="#080A12" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/><circle cx="24" cy="91" r="11.5" fill="#B3DCDE"/><circle cx="56" cy="91" r="11.5" fill="#B3DCDE"/><circle cx="88" cy="91" r="11.5" fill="#3FA7AE"/><circle cx="120" cy="91" r="11.5" fill="#3FA7AE"/><circle cx="162" cy="91" r="11.5" fill="#FF6A00"/><path d="M8 104h192" stroke="#080A12" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/></>,
  "collection": <><path d="M20 104V88a4 4 0 0 1 4-4h40a4 4 0 0 1 4 4v16z" fill="#B3DCDE"/><path d="M80 104V72a4 4 0 0 1 4-4h40a4 4 0 0 1 4 4v32z" fill="#3FA7AE"/><path d="M140 104V54a4 4 0 0 1 4-4h40a4 4 0 0 1 4 4v50z" fill="#FF6A00"/><circle cx="44" cy="69" r="13" fill="#FFFFFF" stroke="#080A12" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/><rect x="91.5" y="41.5" width="25" height="25" rx="3" fill="#FFFFFF" stroke="#080A12" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/><path d="M164 18l15 30.5h-30z" fill="#FFFFFF" stroke="#080A12" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/><path d="M8 104h192" stroke="#080A12" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/></>,
  "return": <><path d="M136 104V56a26 26 0 0 1 52 0v48z" fill="#FFFFFF"/><path d="M136 104V56a26 26 0 0 1 52 0v48" stroke="#080A12" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/><path d="M128 40C104 10 48 14 34 54" stroke="#3FA7AE" strokeWidth="3" strokeLinecap="round" strokeDasharray="1 8"/><path d="M56 91h52M98 81l10 10-10 10" stroke="#FF6A00" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/><circle cx="32" cy="91" r="11.5" fill="#FF6A00"/><circle cx="34" cy="62" r="5" fill="#3FA7AE"/><path d="M8 104h192" stroke="#080A12" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/></>,
  "awareness": <><path d="M70 104a34 34 0 0 1 68 0" stroke="#3FA7AE" strokeWidth="3" strokeLinecap="round"/><path d="M42 104a62 62 0 0 1 124 0" stroke="#3FA7AE" strokeWidth="3" strokeLinecap="round"/><path d="M14 104a90 90 0 0 1 180 0" stroke="#B3DCDE" strokeWidth="3" strokeLinecap="round"/><circle cx="121" cy="74.6" r="7" fill="#3FA7AE"/><circle cx="84.5" cy="76.1" r="7" fill="#3FA7AE"/><circle cx="154.8" cy="68.4" r="7" fill="#3FA7AE"/><circle cx="104" cy="42" r="7" fill="#3FA7AE"/><circle cx="51.4" cy="71.1" r="7" fill="#3FA7AE"/><circle cx="187.4" cy="70.3" r="7" fill="#B3DCDE"/><circle cx="137.7" cy="20.6" r="7" fill="#B3DCDE"/><circle cx="70.3" cy="20.6" r="7" fill="#B3DCDE"/><circle cx="19.4" cy="73.2" r="7" fill="#B3DCDE"/><circle cx="104" cy="91" r="12" fill="#FF6A00"/><path d="M8 104h192" stroke="#080A12" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/></>,
} as const;

/** The bare lines of an icon, for a drawing that has its own frame and scale. */
export const iconLines = (name: IconName): React.ReactNode => ICONS[name];

export type GoalArtName = keyof typeof GOALS;

export function GoalArt({ name, className }: { name: GoalArtName; className?: string }) {
  return <svg viewBox="0 0 208 112" fill="none" aria-hidden="true" className={className}>{GOALS[name]}</svg>;
}

export function EmptyShelf({ className }: { className?: string }) {
  return <svg viewBox="0 0 432 190" fill="none" aria-hidden="true" className={className}><path d="M24 180V58a8 8 0 0 1 8-8h68a8 8 0 0 1 8 8V180" stroke="#A9ABB6" strokeWidth="2" strokeLinecap="round" strokeDasharray="2 7"/><path d="M124 180V92a8 8 0 0 1 8-8h68a8 8 0 0 1 8 8V180" stroke="#A9ABB6" strokeWidth="2" strokeLinecap="round" strokeDasharray="2 7"/><path d="M224 180V128a8 8 0 0 1 8-8h68a8 8 0 0 1 8 8V180" stroke="#A9ABB6" strokeWidth="2" strokeLinecap="round" strokeDasharray="2 7"/><path d="M324 180V154a8 8 0 0 1 8-8h68a8 8 0 0 1 8 8V180" stroke="#A9ABB6" strokeWidth="2" strokeLinecap="round" strokeDasharray="2 7"/><path d="M4 180h424" stroke="#080A12" strokeWidth="2" strokeLinecap="round"/></svg>;
}
