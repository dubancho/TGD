# TGD: Threat-Gated Development

TGD is a security layer for working with coding agents. It doesn't replace your methodology (SDD, FTD, ODD): it adds gates at fixed points and requires every important rule to be executable.

**Thesis:** the agent doesn't decide what is safe. The spec declares what is allowed and the environment prevents the rest.

## Principles

1. **Restriction before instruction.** A rule that only lives in the prompt is a suggestion.
2. **Abuse first.** Every story starts with an abuse case and a failing test.
3. **Declared surface.** Dependencies, endpoints, sensitive data and permissions go in the plan. Anything undeclared is blocked.
4. **Least privilege for the agent.** It doesn't read secrets, doesn't publish and doesn't touch the controls.
5. **Evidence to close.** "Done" means green checks.
6. **Explicit exception.** Only a person skips a gate, and the reason is recorded.

## Exposure levels

| Level | Signals | What it requires |
| --- | --- | --- |
| Low | Styles, copy, internal refactor | Automatic gates |
| Medium | New endpoint, dependency or user input | + declared surface + 1 abuse test |
| High | Auth, payments, personal data, encryption, files, commands | + STRIDE + every abuse test + human review |

## Cycle per change

1. Classify the exposure.
2. Model the abuse.
3. Declare the surface in the plan.
4. Write the abuse test and watch it fail.
5. Implement with the hooks on.
6. Verify: abuse tests green, dependencies, secrets, patterns.
7. Close with evidence in the PR.

## On top of other methodologies

| Base | Where TGD fits |
| --- | --- |
| SDD | Abuse and surface sections in the spec and plan; gates between phases |
| FTD | Surface and abuse test as required checklist items |
| ODD | Automatic gates only; if the signals rise, move up a level |
