#!/usr/bin/env node
// Writes the two logo masters, docs/logo.svg (48 px and up) and docs/logo-small.svg (16-32 px).
// Run: node scripts/make-logo.mjs
//
// The mark is two frosted rounded squares, one turned 45 degrees against the other, with two eyes
// glancing right. Each square's outline is a closed quadratic B-spline over a 16-point control polygon:
// per side, the corner, a point `tight` in from the corner, the side's middle pushed out by `bulge`,
// and a point `tight` in from the next corner. A larger `tight` keeps corners crisper; a positive
// `bulge` bows the sides out. Design notes: docs/design-notes/logo.md.
import { writeFileSync } from "node:fs";

const f = (n) => Number(n.toFixed(3)).toString();

function softSquare(half, tight, bulge) {
  const pts = [];
  for (let q = 0; q < 4; q++) {
    for (let [x, y] of [[-half, -half], [-half + tight, -half], [0, -half - bulge], [half - tight, -half]]) {
      for (let i = 0; i < q; i++) [x, y] = [-y, x];
      pts.push([x, y]);
    }
  }
  // A uniform quadratic B-spline: each segment runs midpoint to midpoint with the shared point as control.
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const n = pts.length;
  let d = `M${mid(pts[0], pts[1]).map(f).join(" ")}`;
  for (let i = 1; i <= n; i++) {
    const c = pts[i % n];
    const e = mid(c, pts[(i + 1) % n]);
    d += `Q${f(c[0])} ${f(c[1])} ${f(e[0])} ${f(e[1])}`;
  }
  return d + "Z";
}

function eyes(xs, y, w, h) {
  const pw = w * 0.46;
  const ph = h * 0.52;
  return xs
    .map(
      (x) =>
        `  <rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(w / 2)}" fill="#F4F8F7"/>\n` +
        `  <rect x="${f(x + w - pw - w * 0.1)}" y="${f(y + h * 0.28)}" width="${f(pw)}" height="${f(ph)}" rx="${f(pw / 2)}" fill="#0E2622"/>`,
    )
    .join("\n");
}

function logo({ small }) {
  const d = softSquare(9.2, 4.2, 0.6);
  const stroke = small ? 0.8 : 0.35;
  const layer = (deg) =>
    `  <path d="${d}" transform="translate(16 16) rotate(${deg})" fill="url(#glass)" stroke="#F4F8F7" stroke-opacity="0.6" stroke-width="${stroke}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${small ? 32 : 256}" height="${small ? 32 : 256}" role="img" aria-label="SystemDesignPartner">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="#07130F"/><stop offset="0.55" stop-color="#123A33"/><stop offset="1" stop-color="#3E8C7C"/></linearGradient>
${small ? "" : `    <radialGradient id="glow" cx="0.75" cy="1.02" r="0.55"><stop offset="0" stop-color="#CFEDE3" stop-opacity="0.75"/><stop offset="1" stop-color="#CFEDE3" stop-opacity="0"/></radialGradient>
`}    <linearGradient id="glass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity="0.36"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0.08"/></linearGradient>
  </defs>
  <rect width="32" height="32" rx="7.2" fill="url(#bg)"/>
${small ? "" : `  <rect width="32" height="32" rx="7.2" fill="url(#glow)"/>\n`}${layer(12)}
${layer(57)}
${small ? eyes([10.4, 16.8], 12, 4.8, 7) : eyes([11.5, 16.7], 13.3, 3.8, 5.3)}
</svg>
`;
}

writeFileSync(new URL("../docs/logo.svg", import.meta.url), logo({ small: false }));
writeFileSync(new URL("../docs/logo-small.svg", import.meta.url), logo({ small: true }));
console.log("Wrote docs/logo.svg and docs/logo-small.svg");
