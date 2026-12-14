import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { ESLint } from "eslint";
import { explainLint } from "./preset.mjs";

const root = process.cwd();
const base = process.env.BASE_SHA;
if (base && !/^[a-f0-9]{40}$/u.test(base))
  throw Error("BASE_SHA에는 Git 커밋 SHA가 필요합니다.");
function gitPaths(...args) {
  return execFileSync("git", args, { encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
}
const changed = new Set(
  base
    ? gitPaths("diff", "--name-only", "-z", base + "...HEAD")
    : [
        ...gitPaths("diff", "--name-only", "-z", "HEAD"),
        ...gitPaths("ls-files", "-z", "--others", "--exclude-standard"),
      ],
);
const policy =
  /^(?:eslint(?:\.bloom)?\.config\.[cm]?js|package(?:-lock)?\.json|tools\/vendor\/bloom-lint\/.*|\.github\/workflows\/.*)$/u;
const full =
  process.argv.includes("--all") ||
  [...changed].some((file) => policy.test(file));
const candidates = full
  ? ["src/**/*.js", "server/**/*.js"]
  : [...changed].filter(
      (file) => /^(?:src|server)\/.*\.js$/u.test(file) && existsSync(file),
    );
const lint = new ESLint({ overrideConfigFile: "eslint.bloom.config.mjs" });
const results = candidates.length
  ? await lint.lintFiles(candidates, { warnIgnored: false })
  : [];
for (const line of explainLint(results, root)) console.log(line);
const errors = results.reduce((total, result) => total + result.errorCount, 0);
const warnings = results.reduce(
  (total, result) => total + result.warningCount,
  0,
);
console.log(
  `BLOOM lint (${full ? "전체" : "변경 파일"}): ${results.length}개 파일 · 오류 ${errors} · 경고 ${warnings}`,
);
process.exitCode = Number(errors > 0);
