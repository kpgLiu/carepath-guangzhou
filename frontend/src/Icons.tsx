const paths = {
  phone: "M4 3h4l2 5-2.5 2q2.5 4 6.5 6.5l2-2.5 5 2v4q0 1-2 1C10 20 4 14 3 5q0-2 1-2Z",
  stethoscope: "M5 4H3v6a5 5 0 0 0 10 0V4h-2M5 3v2m6-2v2m-3 10v1a5.5 5.5 0 0 0 11 0v-3m0 0a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  heart: "M20 5c-2-2-6-2-8 1-2-3-6-3-8-1s-2.5 5-.5 8L12 21l8.5-8C22.5 10 22 7 20 5Z",
  next: "m9 5 7 7-7 7",
  speaker: "M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14",
  stop: "M6 6h12v12H6Z",
  addChat: "M4 4h16v12H9l-5 4zM12 7v6m-3-3h6",
  send: "m3 3 19 9-19 9 3-9zM6 12h15",
  more: "M12 5h.1M12 12h.1M12 19h.1",
  back: "m14 5-7 7 7 7",
  plus: "M3 12h18M12 3v18",
  close: "m6 6 12 12M6 18 18 6",
  down: "m6 9 6 6 6-6",
  privacy: "M12 3 4 6v6q1 6 8 10 7-4 8-10V6zM9 12l2 2 4-4",
  mic: "M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1m-7 8v4m-3 0h6",
  department: "M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16M3 21h18M12 7v5M9.5 9.5h5M10 21v-5h4v5",
  home: "M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z",
  card: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM6 12h5M8.5 9.5v5M15 10h3m-3 4h3",
  companions: "M15 21v-2a6 6 0 0 0-12 0v2m6-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm8-7a3.5 3.5 0 0 1 0 6.8M18 14a5 5 0 0 1 3.5 5v2",
  bookings: "M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2Zm2 2V3m10 4V3M3 10h18M9 15l2 2 4-4",
  account: "M20 21a8 7 0 0 0-16 0m8-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  phrases: "M20 13v-7q0-2-2-2H5Q3 4 3 6v10q0 2 2 2h1v3l5-3h2m-6-9h8m-8 4h5m5 4h.1m3.9 0h.1",
  guide: "M9 5H6q-2 0-2 2v12q0 2 2 2h12q2 0 2-2V7q0-2-2-2h-3M9 3h6v4H9zM8 14l3 3 5-6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  language: "M3 5h11M8 2v3m4 0q-1 8-9 12M5 9q2 4 6 6m1 6 5-12 5 12m-8-4h6",
  aid: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-14v8m-4-4h8",
  check: "M4 12l5 5L20 6",
};
export type IconName = keyof typeof paths;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
