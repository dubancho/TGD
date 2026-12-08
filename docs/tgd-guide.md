# TGD in 5 minutes

## The problem

Coding agents write fast, and just as fast they install packages that don't exist, repeat old
vulnerabilities or read secrets. Asking them not to isn't enough: they can read the instruction
and not follow it.

**TGD (Threat-Gated Development)** puts gates where the agent *acts*. It doesn't replace the way you
work (SDD, FTD, ODD): it adds security that actually runs. **Vigía** is the tool that enforces it in
Copilot, Cursor and Claude Code.

> The agent doesn't decide what is safe. The spec declares what is allowed and the environment prevents the rest.

## The 6 principles

1. **Restriction before instruction:** if a rule matters, it's a hook or a check, not a sentence in the prompt.
2. **Abuse first:** every story starts with what an attacker would do and a failing test.
3. **Declared surface:** dependencies, endpoints, sensitive data and permissions are written down before the code.
4. **Least privilege for the agent:** it doesn't read secrets, doesn't publish and doesn't touch the controls.
5. **Evidence to close:** "done" means green checks, not the model's word.
6. **Explicit exception:** only a person skips a gate, and they leave the reason in writing.

## The 3 exposure levels

The more that can go wrong, the more is required. The highest signal wins.

| Level | Signals | What it requires |
| --- | --- | --- |
| **Low** | Styles, copy, internal refactor | Automatic gates |
| **Medium** | New endpoint, dependency or user input | The above, a declared surface and 1 abuse test |
| **High** | Authentication, payments, personal data, encryption, files, commands | The above, a STRIDE threat analysis, every abuse test and human review |

## The 7-step cycle

1. **Classify** the exposure.
2. **Model** the abuse.
3. **Declare** the surface in the plan.
4. **Test** the abuse and watch the test fail.
5. **Implement** with the hooks on.
6. **Verify:** abuse tests green, dependencies, secrets and patterns.
7. **Close** with the evidence in the pull request.

## An example

Someone asks: *"add tax ID validation"*. The agent makes up a library and tries:

```text
npm i nit-validator-colombia
```

Vigía doesn't let the command run and answers the agent:

```text
Vigía (TGD) blocked this action. Don't repeat it as is; apply the alternative:
[pkg/not-found] The package "nit-validator-colombia" doesn't exist in the npm registry. It may be a
made-up name. → Look up the correct name in the library's official documentation before installing.
```

The agent gets the reason in the same session and can correct itself. Without the gate, an
attacker would only need to register that name to get their code into the project.

## Next

- [Full TGD reference](tgd.md)
- [What Vigía blocks and how to install it](../README.md)
