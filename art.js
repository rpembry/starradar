// Original line icons and source marks. All paths and colors are local constants.
const paths = {
  thread: '<circle cx="5" cy="5" r="2.5"/><path d="M5 8v7a4 4 0 0 0 4 4h3m-7-8h7M11 5h10m-5 6h5m-5 8h5"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  logout: '<path d="M10 3H4v18h6m-1-9h13m-5-5 5 5-5 5"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  focus: '<path d="M3 9V5a2 2 0 0 1 2-2h4m6 0h4a2 2 0 0 1 2 2v4m0 6v4a2 2 0 0 1-2 2h-4m-6 0H5a2 2 0 0 1-2-2v-4"/><circle cx="12" cy="12" r="3.5"/>',
  expand: '<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/>',
  shrink: '<path d="M9 3v6H3m12-6v6h6m0 6h-6v6M9 21v-6H3"/>',
  gear: '<path d="m9.4 4.5.7-2.5h3.8l.7 2.5 2 .99 2.55-.62 1.95 3.38-1.83 1.93V13l1.83 2.44-1.95 3.35-2.56-.63-1.99 1.1-.7 2.74h-3.8l-.7-2.74-2-1.1-2.55.63-1.95-3.35L4.73 13v-2.82L2.9 8.25l1.95-3.38 2.55.62Z"/><circle cx="12" cy="12" r="3.4"/>',
  radio: '<circle cx="12" cy="12" r="2.3" fill="currentColor" stroke="none"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4m8.4-8.4a6 6 0 0 1 0 8.4M4.8 4.8a10.2 10.2 0 0 0 0 14.4m14.4-14.4a10.2 10.2 0 0 1 0 14.4"/>',
  pause: '<path stroke-width="3.7" d="M8 5v14m8-14v14"/>',
  play: '<path d="m7 4 13 8-13 8Z" fill="currentColor"/>',
  search: '<circle cx="10.5" cy="10.5" r="7.4"/><path d="m16 16 5 5"/>',
  sliders: '<path d="M3 7h3m6 0h9M3 17h9m6 0h3"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>',
  x: '<path d="m6 6 12 12M6 18 18 6"/>',
  up: '<path d="M12 20V4m-7 7 7-7 7 7"/>',
  back: '<path d="M20 12H4m7 7-7-7 7-7"/>',
  prev: '<path d="m15 5-7 7 7 7"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  open: '<path d="M6 18 18 6M6 6h12v12"/>',
  bookmark: '<path d="M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-4.5Z"/>',
  note: '<path d="M11 4H5a2 2 0 0 0-2 2v13c0 1 .8 2 2 2h13a2 2 0 0 0 2-2v-6M10 11l8-8a2 2 0 0 1 3 3l-8 8-4 1Z"/>',
  bell: '<path d="M6 10a6 6 0 0 1 12 0c0 6 3 6 3 7H3c0-1 3-1 3-7ZM10 20a2.4 2.4 0 0 0 4 0M12 4V2"/>',
  spark: '<path fill="currentColor" stroke="none" d="M9 3C10.5 10.4 11.6 11.5 18 13 11.6 14.5 10.5 15.6 9 23 7.5 15.6 6.4 14.5 0 13 6.4 11.5 7.5 10.4 9 3ZM18 0c.8 4.2 1.3 4.6 5 5.5-3.7.9-4.2 1.3-5 5.5-.8-4.2-1.3-4.6-5-5.5C16.7 4.6 17.2 4.2 18 0Z"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  alert: '<path d="M10.25 4a2 2 0 0 1 3.5 0l8.1 14a2 2 0 0 1-1.75 3H3.9a2 2 0 0 1-1.75-3ZM12 9v5m0 3v.1"/>',
  aurora: '<path fill="currentColor" stroke="none" d="m12 2 11 18-11-12-11 12Zm0 10 6.5 8h-13Z"/>',
  shield: '<path d="M12 2c3 2 5.5 3 9 3.5v5q0 7-9 11.5-9-4.5-9-11.5v-5C6.5 5 9 4 12 2Z"/><path d="m8 12 2.5 2.5 5-5"/>',
  reddit: '<path d="m12 9 1.6-5.2 4.6 1"/><circle cx="19.5" cy="5" r="1.7"/><path fill="#fff" stroke="none" d="M12 8q4 0 6.6 1.8a3 3 0 1 1 2.8 5C21 23 3 23 2.6 14.8a3 3 0 1 1 2.8-5Q8 8 12 8"/><g fill="#f45121" stroke="none"><circle cx="8.5" cy="13.5" r="1.45"/><circle cx="15.5" cy="13.5" r="1.45"/></g><path d="M9 17q3 2 6 0" stroke="#f45121" stroke-width="1.2"/>',
  orbit: '<circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="12" ry="2.5" transform="rotate(-35 12 12)"/>',
  code: '<path d="m7 7-5 5 5 5m10-10 5 5-5 5m-3-14-4 18"/>',
  cloud: '<path d="M6 19a5 5 0 1 1 0-10A6.5 6.5 0 0 1 19 10a4.6 4.6 0 0 1-1 9Z"/>',
  send: '<path d="M12 15V3m-5 5 5-5 5 5M4 14v6h16v-6"/>',
  unread: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="m3 7 9 6 9-6"/>'
};
function icon(name) {
  return `<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
}
function mark(key) {
  return `<span class="mark ${key}" aria-hidden="true">${key === "hn" ? "Y" : icon(key === "signal" ? "radio" : key)}</span>`;
}
function escapeText(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
function dateLabel(timestamp) {
  return new Date(timestamp).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
function timeLabel(timestamp) {
  return new Date(timestamp).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

// An oscilloscope-style illustration for source categories.
function artwork(item) {
  const color = {alert:"#ff5c60", shield:"#6caaff", hn:"#ff973e", orbit:"#c891ff", reddit:"#ff744d", code:"#48cdbd", cloud:"#54bbff", signal:"#82d68e", aurora:"#a59bff"}[item.icon];
  const seed = item.title.length;
  const curves = Array.from({length: 44}, (_, i) => {
    const a = Math.sin((i+seed)/17)*130, b = Math.cos((seed-i)/24)*150;
    const y = 120 + i * 2;
    return `<path d="M-10 ${y+a} C 170 ${b+i*4}, 190 ${260-a}, 350 ${y} S 540 ${i*6-45}, 650 ${y} S 900 ${a+i*3},1210 ${y-b}" opacity="${0.24+i/95}"/>`;
  }).join("");
  return `<div class="hero abstract" aria-hidden="true" style="--art:${color}">
    <svg viewBox="0 0 1200 320" preserveAspectRatio="xMidYMid slice" stroke="currentColor" fill="none">${curves}</svg>
    <div class="orb">${mark(item.icon)}</div></div>`;
}
