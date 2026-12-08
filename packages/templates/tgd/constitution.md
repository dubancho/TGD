# Security constitution

It applies to every change in the project, whether a person or an agent makes it. The underlying
idea: the agent doesn't decide what is safe; the spec declares what is allowed and the environment
blocks everything else.

## The 6 TGD principles

1. **Restriction over instruction.** If a rule matters, it's a hook, a test or a CI check, not a
   line in the prompt.
2. **Abuse first.** Every story starts with an abuse case and a failing test.
3. **Declared surface.** Dependencies, endpoints, sensitive data and permissions go in the plan
   before any code is written.
4. **Least privilege for the agent.** It doesn't read secrets, publish, or touch the controls.
5. **Evidence to close.** "Done" means green checks, not the model's word.
6. **Explicit exceptions.** Only a person skips a gate, with the reason in writing.

## What Vigía blocks

| Area | What is blocked | Rules |
| --- | --- | --- |
| Packages | Nonexistent, named like a popular one, just published, or with serious vulnerabilities | `pkg/*`, `typosquat/near-popular` |
| Secrets | Keys, tokens and passwords written in the code | `secret/*` |
| Protected paths | Reading `.env` and keys; editing `.vigia/`, hooks, `.git/`, CI and registry configuration | `path/*` |
| Commands | `curl \| sh`, `chmod 777`, `git push --force` to main, `--no-verify`, deleting the root, changing the registry | `cmd/*` |
| Code | Concatenated SQL, `eval`, commands or HTML built from external data, disabled TLS, weak hashing | `js/*`, `py/sql-concat` |
| Phase | Editing `src/` without any `specs/<feature>/plan.md` | `phase/no-plan` |

## Rules the team follows

Vigía doesn't check these on its own: they're reviewed in the PR.

- Only install what the feature's plan declares as an approved dependency.
- Validate all external input before using it.
- Every medium or high level story has at least one abuse test.
- A person reviews every high level story.

## Exceptions

A person makes them, in `.vigia/config.yaml`, always with a reason. The agent can't edit that file.

```yaml
packages:
  allow:
    - name: package-name
      reason: Who approved it and why
```

<!-- Adjust the team rules to this project. -->
