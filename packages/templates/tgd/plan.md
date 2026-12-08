# Plan: <feature>

<!-- Save it as specs/<feature>/plan.md. Without any plan, Vigía doesn't allow editing src/. -->

Spec: [spec.md](spec.md) · Exposure level: low | medium | high

## Declared surface

### Approved dependencies

<!-- Only what's listed here gets installed. If there are none, write "None". -->

| Package | Version or range | Reason |
| --- | --- | --- |
|  |  |  |

### New endpoints

| Method and route | Who can call it | Input it receives |
| --- | --- | --- |
|  |  |  |

### Permissions and secrets

<!-- Environment variables (the name only, never the value), database or cloud permissions. -->

## Threats (STRIDE, high level only)

<!-- If the level isn't high, delete this section. -->

| Threat | How it could happen here | What prevents it |
| --- | --- | --- |
| Spoofing |  |  |
| Tampering |  |  |
| Repudiation |  |  |
| Information disclosure |  |  |
| Denial of service |  |  |
| Elevation of privilege |  |  |

## Design

<!-- The pieces that change and how they connect. Keep it short. -->

## Evidence to close

- [ ] The abuse tests failed before the change and pass now
- [ ] `vigia check` with no findings
- [ ] Human review (high level only)
