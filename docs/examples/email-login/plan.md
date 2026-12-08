# Plan: email login

Filled-in example of the [`plan.md`](../../../packages/templates/tgd/plan.md) template.

Spec: [spec.md](spec.md) · Exposure level: high

## Declared surface

### Approved dependencies

| Package | Version or range | Reason |
| --- | --- | --- |
| `express` | `^5` | HTTP server |
| `argon2` | `^0.44` | Password hashing that resists brute force |
| `express-rate-limit` | `^8` | Attempt limit (abuse 1) |

`argon2` compiles code on install: Vigía warns about it with `pkg/install-scripts`.

### New endpoints

| Method and route | Who can call it | Input it receives |
| --- | --- | --- |
| `POST /login` | Anyone | `email`, `password` |
| `POST /logout` | Signed-in users | Session cookie |

### Permissions and secrets

- `SESSION_SECRET` and `DATABASE_URL` come from environment variables, declared without a value in `.env.example`.
- The database user only reads `users` and writes `sessions`.

## Threats (STRIDE, high level only)

| Threat | How it could happen here | What prevents it |
| --- | --- | --- |
| Spoofing | Guessing passwords | Attempt limit and argon2 |
| Tampering | SQL injection in the email | Parameterized queries |
| Repudiation | Denying an access | Log of attempts with date and IP |
| Information disclosure | Enumerating emails | Identical answer for both errors |
| Denial of service | Flooding the hash with requests | Per-IP limit before computing the hash |
| Elevation of privilege | Reusing someone else's session | Random token, with expiry and rotated on sign-in |

## Design

`routes/login` validates the input, applies the limit and calls `auth/verify`, which looks up the user
with a parameterized query and compares the hash. If it matches, `auth/session` creates the token.

## Evidence to close

- [ ] The 4 abuse tests failed before the change and pass now
- [ ] `vigia check` with no findings
- [ ] Human review
