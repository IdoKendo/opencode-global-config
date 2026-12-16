import fs from "node:fs";
import path from "node:path";

const repoRoot = process.cwd();

const EXCLUDED_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  "dist",
  "build",
  "coverage",
]);

export function walkFiles() {
  const files = [];

  function walk(currentDir) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const absolutePath = path.join(currentDir, entry.name);
      const relativePath = path.relative(repoRoot, absolutePath).split(path.sep).join("/");

      if (entry.isDirectory()) {
        if (!EXCLUDED_DIRS.has(entry.name)) {
          walk(absolutePath);
        }
        continue;
      }

      if (entry.isFile()) {
        files.push({ absolutePath, relativePath });
      }
    }
  }

  walk(repoRoot);
  return files;
}

export function readTextFile(filePath) {
  return fs.readFileSync(filePath, "utf8");
}
