import { readFileSync, writeFileSync, readdirSync } from "node:fs";
const path = "dist/sw.js";
const assets = readdirSync("dist/assets").map((name) => "/assets/" + name);
writeFileSync(
  path,
  readFileSync(path, "utf8").replace(
    '"/stadium.jpg"',
    JSON.stringify(["/stadium.jpg", ...assets]).slice(1, -1),
  ),
);
