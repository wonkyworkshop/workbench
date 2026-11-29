# Changelog

All notable user-facing changes to Workbench are recorded here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.1] - 2026-11-29

### Added

- GitHub CI and release workflows equivalent to the Forgejo workflows.
- GitHub Pages deployment for the hosted project site.
- Open-source contribution, security, licensing, and release documentation.

### Changed

- Release notes are now sourced from this changelog and validated before an
  image or release is published.

## [0.2.0] - 2026-11-23

### Added

- Added a read-only `GET /summary` endpoint for external monitoring.
- Added dedicated Basic authentication for summary access, including support
  for Docker-style secret files.
- Added notebook, session, attachment, and storage-size summary values.

### Security

- Summary authentication is throttled independently from interactive login.
- Summary passwords require at least 32 characters.

## [0.1.0] - 2026-11-21

### Added

- Initial self-hosted Workbench application.
- Rich session notes, captures, decisions, photos, files, videos, milestones,
  checkpoints, search, and notebook timelines.
- SQLite persistence, filesystem attachments, revision-aware autosave, and
  portable ZIP backups.
- Single-account authentication and configurable upload and session limits.
- Docker image, lifecycle helpers, and Forgejo CI and release automation.

[Unreleased]: https://github.com/wonkyworkshop/workbench/compare/v0.2.1...HEAD
[0.2.1]: https://github.com/wonkyworkshop/workbench/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/wonkyworkshop/workbench/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/wonkyworkshop/workbench/releases/tag/v0.1.0
