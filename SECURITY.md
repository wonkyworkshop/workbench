# Security policy

## Supported versions

Workbench is currently pre-1.0. Security fixes are provided for the latest
released version only. Upgrade to the newest release before reporting a
problem that may already have been fixed.

## Reporting a vulnerability

Do not open a public issue for a suspected vulnerability or include secrets,
personal notebook data, authentication files, databases, or backups in a
report.

Use GitHub's **Security → Report a vulnerability** feature for
`wonkyworkshop/workbench`. If reporting from the Forgejo mirror, contact the
repository owner privately.

Include the affected version, deployment method, impact, reproduction steps,
and any suggested mitigation. Use synthetic data. You should receive an
acknowledgement within seven days; timing for a fix and disclosure will depend
on severity and complexity.

## Deployment scope

Workbench is a single-account self-hosted application. Operators are
responsible for TLS termination, access to the data volume and backups, host
security, and timely upgrades. Review the
[deployment security notes](docs/deployment.md#security-notes) before exposing
an installation outside a trusted network.
