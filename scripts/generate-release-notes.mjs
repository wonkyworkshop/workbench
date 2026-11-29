#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const [tag, serverUrl, repository, image] = process.argv.slice(2);
if (!tag || !serverUrl || !repository || !image) {
  console.error("Usage: generate-release-notes.mjs <tag> <server-url> <owner/repo> <image>");
  process.exit(1);
}

const versionTag = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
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

const contributors = new Set();

for (const record of log.split("\x1e")) {
  const [sha, , author] = record.trim().split("\x1f");
  if (!sha) continue;
  contributors.add(author);
}

const version = tag.replace(/^v/, "");
const isPrerelease = version.includes("-");
const changelog = readFileSync("CHANGELOG.md", "utf8");
const releaseHeading = new RegExp(`^## \\[${escapeRegExp(version)}\\] - \\d{4}-\\d{2}-\\d{2}\\s*$`, "m");
const headingMatch = releaseHeading.exec(changelog);
if (!headingMatch) {
  console.error(`CHANGELOG.md has no dated section for ${version}.`);
  process.exit(1);
}
const sectionStart = headingMatch.index + headingMatch[0].length;
const nextHeading = changelog.slice(sectionStart).search(/^(?:## \[|\[Unreleased\]:)/m);
const changes = changelog.slice(
  sectionStart,
  nextHeading < 0 ? changelog.length : sectionStart + nextHeading
).trim();
if (!changes) {
  console.error(`CHANGELOG.md section ${version} is empty.`);
  process.exit(1);
}
const isGitHub = new URL(serverUrl).hostname === "github.com";
const compareUrl = previousTag
  ? `${serverUrl}/${repository}/compare/${previousTag}...${tag}`
  : isGitHub
    ? `${serverUrl}/${repository}/commits/${tag}`
    : `${serverUrl}/${repository}/commits/tag/${tag}`;
const sourcePath = isGitHub
  ? `${serverUrl}/${repository}/blob/${tag}`
  : `${serverUrl}/${repository}/src/tag/${tag}`;
const lines = [
  `## Workbench ${tag}`,
  "",
  previousTag
    ? `Changes since [${previousTag}](${serverUrl}/${repository}/releases/tag/${previousTag}).`
    : "Initial tagged release of Workbench.",
  "",
  changes,
  ""
];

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
  `Keep \`/data\` on a persistent volume and review the [upgrade instructions](${sourcePath}/docs/deployment.md#upgrades) before replacing an existing deployment.`,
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

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
