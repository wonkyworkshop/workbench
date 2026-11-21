#!/usr/bin/env node

import { execFileSync } from "node:child_process";

const [tag, serverUrl, repository, image] = process.argv.slice(2);
if (!tag || !serverUrl || !repository || !image) {
  console.error("Usage: generate-release-notes.mjs <tag> <server-url> <owner/repo> <image>");
  process.exit(1);
}

const versionTag = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const tags = execFileSync("git", ["tag", "--merged", tag, "--sort=-version:refname"], { encoding: "utf8" })
  .trim()
  .split("\n")
  .filter((candidate) => candidate !== tag && versionTag.test(candidate));
const previousTag = tags[0];
const range = previousTag ? `${previousTag}..${tag}` : tag;
const log = execFileSync(
  "git",
  ["log", range, "--format=%H%x1f%h%x1f%an%x1f%s%x1f%b%x1e"],
  { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 }
);

const groups = new Map([
  ["breaking", { title: "Breaking Changes", entries: [] }],
  ["feat", { title: "Features", entries: [] }],
  ["fix", { title: "Fixes", entries: [] }],
  ["perf", { title: "Performance", entries: [] }],
  ["docs", { title: "Documentation", entries: [] }],
  ["other", { title: "Other Changes", entries: [] }],
  ["maintenance", { title: "Maintenance", entries: [] }]
]);
const maintenanceTypes = new Set(["build", "chore", "ci", "refactor", "revert", "style", "test"]);
const contributors = new Set();

for (const record of log.split("\x1e")) {
  const [sha, shortSha, author, subject = "", body = ""] = record.trim().split("\x1f");
  if (!sha) continue;

  contributors.add(author);
  const conventional = subject.match(/^([a-z]+)(?:\(([^)]+)\))?(!)?:\s+(.+)$/i);
  const type = conventional?.[1].toLowerCase();
  const scope = conventional?.[2];
  const summary = conventional?.[4] ?? subject;
  const breaking = conventional?.[3] === "!" || /(^|\n)BREAKING[ -]CHANGE:/i.test(body);
  const key = breaking ? "breaking" : groups.has(type) ? type : maintenanceTypes.has(type) ? "maintenance" : "other";
  const scopePrefix = scope ? `**${escapeMarkdown(scope)}:** ` : "";
  const commitUrl = `${serverUrl}/${repository}/commit/${sha}`;
  groups.get(key).entries.push(`- ${scopePrefix}${escapeMarkdown(summary)} ([${shortSha}](${commitUrl}))`);
}

const version = tag.replace(/^v/, "");
const isPrerelease = version.includes("-");
const compareUrl = previousTag
  ? `${serverUrl}/${repository}/compare/${previousTag}...${tag}`
  : `${serverUrl}/${repository}/commits/tag/${tag}`;
const lines = [
  `## Workbench ${tag}`,
  "",
  previousTag
    ? `Changes since [${previousTag}](${serverUrl}/${repository}/releases/tag/${previousTag}).`
    : "Initial tagged release of Workbench.",
  ""
];

for (const group of groups.values()) {
  if (group.entries.length === 0) continue;
  lines.push(`### ${group.title}`, "", ...group.entries, "");
}

lines.push(
  "### Container",
  "",
  "```sh",
  `docker pull ${image}:${version}`,
  `docker run --rm -p 8080:8080 -v workbench-data:/data ${image}:${version}`,
  "```",
  "",
  isPrerelease
    ? "Prerelease images are published only with their exact version tag."
    : `This stable image is also published as \`${image}:latest\`.`,
  `Keep \`/data\` on a persistent volume and review the [upgrade instructions](${serverUrl}/${repository}/src/tag/${tag}/docs/deployment.md#upgrades) before replacing an existing deployment.`,
  "",
  "### Contributors",
  "",
  [...contributors].sort((a, b) => a.localeCompare(b)).map((author) => `- ${escapeMarkdown(author)}`).join("\n") || "- No commits found",
  "",
  `**[Full changelog](${compareUrl})**`,
  ""
);

process.stdout.write(lines.join("\n"));

function escapeMarkdown(value) {
  return value.replace(/([\\`*_[\]<>])/g, "\\$1");
}
