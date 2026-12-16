type IconName =
  | 'dashboard'
  | 'projects'
  | 'knowledge'
  | 'growth'
  | 'search'
  | 'compass'
  | 'checkpoint'
  | 'logout'
  | 'shield'
  | 'refresh'
  | 'close'
  | 'mentor'
  | 'compare'
  | 'calendar'
  | 'repair'
  | 'group'
  | 'agent'
  | 'code'
  | 'test'
  | 'document'
  | 'arrow'
  | 'grid'
  | 'list'
  | 'plus'
  | 'clock'
  | 'bookmark'
  | 'layers'
  | 'activity'
  | 'delivery';
const paths: Record<IconName, string> = {
  dashboard: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  projects: 'M3 7V5a1 1 0 0 1 1-1h5l3 3h8a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7Zm0 3h18',
  knowledge: 'M4 4h6l2 2 2-2h6v15h-6l-2 2-2-2H4V4Zm8 2v15M7 8h2m-2 4h2m6-4h2m-2 4h2',
  growth: 'M4 3v17h17M8 15l4-5 4 2 5-7',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM16 16l5 5',
  compass: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM16 8l-2.5 5.5L8 16l2.5-5.5L16 8Z',
  checkpoint: 'M4 5v14M4 8h9l-2 3 2 3H4m11 5h5m-2-2 2 2-2 2',
  logout: 'M10 4H5v16h5m-1-8h11m-4-4 4 4-4 4',
  shield: 'M12 3 5 6v5c0 4 2.2 7.1 7 10 4.8-2.9 7-6 7-10V6l-7-3Zm-3 9 2 2 4-4',
  refresh: 'M20 7v5h-5M20 12a8 8 0 1 0-2.3 5.7',
  close: 'm6 6 12 12M18 6 6 18',
  mentor: 'M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-9l-5 4v-4H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM7 9h10M7 13h6',
  compare: 'M8 3 4 7l4 4M4 7h15M16 13l4 4-4 4M20 17H5',
  calendar: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18M8 15l3 3 5-5',
  repair: 'M14 3a6 6 0 0 0-3.7 7.4l-7 7a2.2 2.2 0 1 0 3.1 3.1l7-7A6 6 0 0 0 21 6l-4 4-3-1-1-3 3-3Z',
  group: 'M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1M16 4a4 4 0 0 1 0 8m2 2a5 5 0 0 1 4 5v1',
  agent: 'M7 3h10v5H7zM7 16h10v5H7zM2 10h5v4H2zm15 0h5v4h-5zM12 8v8M7 12h10',
  code: 'm8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18',
  test: 'M9 3h6m-5 0v7L4 20h16l-6-10V3M8 14h8',
  document: 'M5 2h9l5 5v15H5V2Zm9 0v6h5M8 12h8m-8 4h8',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  list: 'M8 5h13M8 12h13M8 19h13M3 5h.01M3 12h.01M3 19h.01',
  plus: 'M12 4v16M4 12h16',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3 2',
  bookmark: 'M6 3h12v18l-6-4-6 4V3Z',
  layers: 'm12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  activity: 'M2 12h4l3-8 5 16 3-8h5',
  delivery: 'M9 4H5v17h14V4h-4M9 2h6v5H9V2Zm-1 12 3 3 5-6',
};
export function UiIcon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export type { IconName };
