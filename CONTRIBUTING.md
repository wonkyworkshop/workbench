# Contributing to Workbench

Thank you for considering a contribution.

## Before starting

- Search existing issues and pull requests before opening a duplicate.
- Open an issue before making a large behavioral or architectural change.
- Do not include private notebook data, credentials, or production backups in
  an issue, test fixture, or commit.
- Report security problems using the process in [SECURITY.md](SECURITY.md),
  not a public issue.

## Development

Workbench requires Node.js 24 or newer.

```sh
git clone https://github.com/wonkyworkshop/workbench.git
cd workbench
npm ci
npm run dev
```

See [the development guide](docs/development.md) for runtime modes, FFmpeg
requirements, code organization, and common pitfalls.

Before submitting a pull request, run:

```sh
npm test
npm run build
```

Keep changes focused and add tests for behavior that can regress. Update the
relevant documentation and the `Unreleased` section of
[CHANGELOG.md](CHANGELOG.md) when a change affects users or operators.

## Commits and pull requests

Use a clear imperative commit subject. Conventional Commit prefixes such as
`feat:`, `fix:`, `docs:`, `test:`, and `ci:` are encouraged because they make
history easier to scan.

A pull request should explain:

- what changed and why;
- how it was tested;
- any data, deployment, security, or compatibility impact;
- screenshots for visible interface changes.

By contributing, you agree that your contribution is licensed under the
project's [MIT License](LICENSE).
