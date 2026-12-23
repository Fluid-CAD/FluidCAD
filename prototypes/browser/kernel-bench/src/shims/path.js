// Browser stub for node:path — POSIX-only, covering what lib/io uses
// (join, resolve, sep, dirname, basename, extname).
export const sep = "/";

function normalize(parts) {
  const out = [];
  for (const part of parts) {
    for (const seg of part.split("/")) {
      if (seg === "" || seg === ".") {
        continue;
      }
      if (seg === "..") {
        out.pop();
      } else {
        out.push(seg);
      }
    }
  }
  return out;
}

export function join(...parts) {
  const abs = parts[0]?.startsWith("/");
  return (abs ? "/" : "") + normalize(parts).join("/");
}

export function resolve(...parts) {
  return "/" + normalize(parts).join("/");
}

export function dirname(p) {
  const i = p.lastIndexOf("/");
  return i <= 0 ? (p.startsWith("/") ? "/" : ".") : p.slice(0, i);
}

export function basename(p) {
  return p.slice(p.lastIndexOf("/") + 1);
}

export function extname(p) {
  const base = basename(p);
  const i = base.lastIndexOf(".");
  return i <= 0 ? "" : base.slice(i);
}

export default { sep, join, resolve, dirname, basename, extname };
