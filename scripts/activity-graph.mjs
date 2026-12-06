// Generates assets/activity-graph.svg: a line graph of daily contributions
// over the last N days, from GitHub's GraphQL API. No dependencies (Node 18+).
//
// Env: GITHUB_TOKEN (required), GH_USER (default: repo owner), DAYS (default 31)

import { mkdir, writeFile } from "node:fs/promises";

const token = process.env.GITHUB_TOKEN;
const user = process.env.GH_USER || process.env.GITHUB_REPOSITORY_OWNER;
const DAYS = Number(process.env.DAYS || 31);
const OUT = process.env.OUT || "assets/activity-graph.svg";
if (!token || !user) throw new Error("GITHUB_TOKEN and GH_USER are required");

const theme = {
  bg: "#1f2937",
  line: "#0e75b6",
  point: "#88c0d0",
  area: "#0e75b6",
  grid: "#374151",
  axis: "#9ca3af",
  title: "#ffffff",
};

async function fetchDays() {
  const to = new Date();
  const from = new Date(to.getTime() - (DAYS + 1) * 86400000);
  const query = `query($login:String!,$from:DateTime!,$to:DateTime!){
    user(login:$login){ contributionsCollection(from:$from,to:$to){
      contributionCalendar{ weeks{ contributionDays{ date contributionCount } } } } } }`;
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "activity-graph" },
    body: JSON.stringify({ query, variables: { login: user, from: from.toISOString(), to: to.toISOString() } }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`GraphQL error: ${JSON.stringify(json.errors || json)}`);
  const days = json.data.user.contributionsCollection.contributionCalendar.weeks
    .flatMap((w) => w.contributionDays)
    .map((d) => ({ date: d.date, count: d.contributionCount }));
  return days.slice(-DAYS);
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function niceMax(v) {
  if (v <= 4) return 4;
  const mag = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= v) return m * mag;
  return 10 * mag;
}

function render(days) {
  const W = 1000, H = 360;
  const pad = { top: 70, right: 30, bottom: 55, left: 55 };
  const cw = W - pad.left - pad.right, ch = H - pad.top - pad.bottom;
  const max = niceMax(Math.max(...days.map((d) => d.count)));
  const total = days.reduce((a, d) => a + d.count, 0);
  const active = days.filter((d) => d.count > 0).length;
  const x = (i) => pad.left + (days.length === 1 ? cw / 2 : (i / (days.length - 1)) * cw);
  const y = (v) => pad.top + ch - (v / max) * ch;

  const pts = days.map((d, i) => [x(i), y(d.count)]);
  // Monotone-ish smoothing via cardinal spline with low tension, clamped so it never dips below 0.
  const linePath = pts.reduce((acc, [px, py], i) => {
    if (i === 0) return `M${px.toFixed(1)},${py.toFixed(1)}`;
    const [x0, y0] = pts[i - 1];
    const mx = (x0 + px) / 2;
    return `${acc} C${mx.toFixed(1)},${y0.toFixed(1)} ${mx.toFixed(1)},${py.toFixed(1)} ${px.toFixed(1)},${py.toFixed(1)}`;
  }, "");
  const base = pad.top + ch;
  const areaPath = `${linePath} L${pts.at(-1)[0].toFixed(1)},${base} L${pts[0][0].toFixed(1)},${base} Z`;

  const ticks = [4, 5, 3, 2].find((t) => Number.isInteger(max / t)) || 4;
  const grid = Array.from({ length: ticks + 1 }, (_, k) => {
    const v = (max / ticks) * k, gy = y(v);
    return `<line x1="${pad.left}" x2="${W - pad.right}" y1="${gy}" y2="${gy}" stroke="${theme.grid}" stroke-dasharray="3 4"/>` +
      `<text x="${pad.left - 10}" y="${gy + 4}" text-anchor="end">${Number.isInteger(v) ? v : v.toFixed(1)}</text>`;
  }).join("");

  const fmt = (iso) => { const [, m, d] = iso.split("-"); return `${Number(d)}/${Number(m)}`; };
  const xLabels = days.map((d, i) => (i % 3 === 0 || i === days.length - 1)
    ? `<text x="${x(i)}" y="${base + 22}" text-anchor="middle">${fmt(d.date)}</text>` : "").join("");

  const dots = days.map((d, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(d.count).toFixed(1)}" r="${d.count ? 3.5 : 2}" fill="${d.count ? theme.point : theme.grid}"><title>${esc(d.date)}: ${d.count} contribution${d.count === 1 ? "" : "s"}</title></circle>`).join("");

  const updated = new Date().toISOString().slice(0, 10);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(user)}'s contributions over the last ${DAYS} days: ${total} total">
<style>text{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;fill:${theme.axis};font-size:12px}</style>
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${theme.area}" stop-opacity="0.45"/><stop offset="1" stop-color="${theme.area}" stop-opacity="0"/></linearGradient></defs>
<rect width="${W}" height="${H}" rx="10" fill="${theme.bg}"/>
<text x="${W / 2}" y="34" text-anchor="middle" style="fill:${theme.title};font-size:18px;font-weight:600">${esc(user)}'s Contribution Graph</text>
<text x="${W / 2}" y="54" text-anchor="middle">${total} contributions · ${active} active days · last ${DAYS} days</text>
${grid}
<path d="${areaPath}" fill="url(#g)"/>
<path d="${linePath}" fill="none" stroke="${theme.line}" stroke-width="2.5" stroke-linejoin="round"/>
${dots}
${xLabels}
<text x="${W / 2}" y="${H - 10}" text-anchor="middle" style="font-size:11px">Days · updated ${updated}</text>
<text transform="translate(16 ${pad.top + ch / 2}) rotate(-90)" text-anchor="middle" style="font-size:11px">Contributions</text>
</svg>
`;
}

const days = await fetchDays();
await mkdir(OUT.split("/").slice(0, -1).join("/") || ".", { recursive: true });
await writeFile(OUT, render(days));
console.log(`Wrote ${OUT}: ${days.length} days, ${days.reduce((a, d) => a + d.count, 0)} contributions`);
