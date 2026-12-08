# Spec: email login

Filled-in example of the [`spec.md`](../../../packages/templates/tgd/spec.md) template.

## What and for whom

A registered person signs in with their email and password and gets an 8-hour session. It works
if with the right data they see their profile, and with wrong data they get a message that reveals nothing.

## Sensitive data

| Data | Where it's stored | Who can see it |
| --- | --- | --- |
| Email | `users` table | The person and support |
| Password hash | `users` table | Nobody; only the server compares it |
| Session token | `HttpOnly` cookie | The person's browser |

## Exposure level

**High** (STRIDE, every abuse test and human review)
- [x] Authentication or permissions
- [x] Personal data
- [x] Encryption

**Medium**
- [x] New endpoint
- [x] New dependency
- [x] New user input

**Level:** high

## Abuse cases

| # | The attacker tries to… | What must happen… | Test |
| --- | --- | --- | --- |
| 1 | Try many passwords against one email | The sixth attempt within 15 minutes gets a 429 | `blocks after five failed attempts` |
| 2 | Find out which emails are registered | Same message and code whether the email doesn't exist or the password is wrong | `doesn't reveal whether the email exists` |
| 3 | Inject SQL in the email field (`' OR 1=1 --`) | Answers 401 with no database error | `treats the email as data` |
| 4 | Steal the session from a script on the page | The cookie isn't reachable from JavaScript | `the cookie is HttpOnly, Secure and SameSite` |
