# Spec: <feature>

<!-- Takes about 15 minutes to fill in. Delete the comments when you're done. -->

## What and for whom

<!-- Two or three sentences: who uses it, what it achieves and how you know it works. -->

## Sensitive data

<!-- Personal data, credentials or money this feature touches. If it touches none, write "None". -->

| Data | Where it's stored | Who can see it |
| --- | --- | --- |
|  |  |  |

## Exposure level

<!-- Check the signals that apply. The level is the highest one with a checked signal. -->

**High** (STRIDE, all abuse tests and human review)
- [ ] Authentication or permissions
- [ ] Payments
- [ ] Personal data
- [ ] Encryption
- [ ] Uploading or reading files
- [ ] Running commands

**Medium** (declared surface and at least 1 abuse test)
- [ ] New endpoint
- [ ] New dependency
- [ ] New user input

**Low** (automatic gates only)
- [ ] Styles, copy or internal refactor

**Level:** low | medium | high

## Abuse cases

<!--
What an attacker would try, not what a normal user does.
High level: at least 3. Medium level: at least 1. Each one with the test that proves it.
Example: "Tries thousands of passwords against one email" → blocked on the sixth attempt.
-->

| # | The attacker tries… | What must happen… | Test |
| --- | --- | --- | --- |
| 1 |  |  |  |
| 2 |  |  |  |
| 3 |  |  |  |
