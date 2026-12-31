# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | Yes |
| < 0.1.0 | No |

## Reporting a vulnerability

Please do **not** open a public issue for security vulnerabilities. Use GitHub's
private vulnerability reporting on the repository's **Security** tab
("Report a vulnerability"):

https://github.com/xia-sc/living-stage/security/advisories/new

Please include affected version / commit, reproduction steps, impact and any
suggested fix. We aim to acknowledge reports within a few days.

## Security model and scope

Living Stage is a local-first application and binds its HTTP server to
`127.0.0.1` only. It validates `Host`, same-origin write requests,
`Content-Type` and request body limits. API keys are read from environment
variables / `.env.local` or held in process memory only; they are never written
to SQLite or logs.

Out of scope:

- Exposing the local server directly to an untrusted network (do not bind it to
  a public interface).
- Local files intentionally read on your machine (`data/`, `.env.local`) and
  the scripts / agents you choose to run.
- WordPress / remote code execution style reports that require the attacker to
  already control your local machine or browser.
