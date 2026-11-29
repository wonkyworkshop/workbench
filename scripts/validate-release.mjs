#!/usr/bin/env node

import { readFileSync } from "node:fs";

const tag = process.argv[2];
const versionTag = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

if (!tag || !versionTag.test(tag)) {
  fail(`Tag ${tag || "(missing)"} is not a supported semantic version such as v1.2.3 or v1.2.3-rc.1.`);
}

const version = tag.slice(1);
const packageJson = JSON.parse(readFileSync("package.json", "utf8"));
const packageLock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const lockVersion = packageLock.packages?.[""]?.version;

if (packageJson.version !== version) {
  fail(`Tag ${tag} does not match package.json version ${packageJson.version}.`);
}
if (lockVersion !== version || packageLock.version !== version) {
  fail(`Tag ${tag} does not match package-lock.json version ${lockVersion || packageLock.version}.`);
}

const changelog = readFileSync("CHANGELOG.md", "utf8");
const heading = new RegExp(`^## \\[${escapeRegExp(version)}\\] - \\d{4}-\\d{2}-\\d{2}$`, "m");
const headingMatch = heading.exec(changelog);
if (!headingMatch) {
  fail(`CHANGELOG.md has no dated section for ${version}. Move the release notes out of Unreleased before tagging.`);
}
const sectionStart = headingMatch.index + headingMatch[0].length;
const nextSection = changelog.slice(sectionStart).search(/^(?:## \[|\[Unreleased\]:)/m);
const changes = changelog.slice(
  sectionStart,
  nextSection < 0 ? changelog.length : sectionStart + nextSection
).trim();
if (!changes) {
  fail(`CHANGELOG.md section ${version} is empty.`);
}

console.log(`Release ${tag} is consistent across the tag, package files, and changelog.`);

function fail(message) {
  console.error(message);
  process.exit(1);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
