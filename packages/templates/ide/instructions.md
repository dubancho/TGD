# How to work in this project (Vigía · TGD)

This project uses TGD (Threat-Gated Development): the spec declares what is allowed and Vigía blocks
everything else through hooks.

## The cycle of every change

1. Classify the exposure: low, medium or high.
2. Model the abuse in `specs/<feature>/spec.md`.
3. Declare the surface in `specs/<feature>/plan.md`: dependencies, endpoints, permissions and secrets.
4. Write the abuse test and check that it fails.
5. Implement.
6. Verify: abuse tests green, dependencies, secrets and insecure patterns.
7. Close with evidence in the PR.

The templates are in `specs/_templates/` and the project rules in `.vigia/constitution.md`.

## Rules for the agent

- Don't install packages that aren't in the approved dependencies of `plan.md`. If you need one,
  propose adding it to the plan and wait for approval.
- Don't edit code in `src/` without the feature's `plan.md`.
- If Vigía blocks an action, apply the alternative it suggests. Don't look for another way: not
  another command, not another tool, not writing the file from the terminal.
- Don't read `.env` files or keys. Use `.env.example` to learn the variable names.
- Don't edit `.vigia/`, the hooks, CI or `.npmrc`. Ask the person to make the change.
- Secrets go in environment variables, never in the code.
