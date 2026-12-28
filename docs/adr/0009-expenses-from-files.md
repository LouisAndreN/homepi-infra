# ADR 0009: expenses are imported from the providers' files, not collected from payment mails

Status: accepted, 2026-12-28.

## Context

The dashboard must show where the money goes (PayPay, SMBC card, SMBC account). Two ways were compared; the first was
designed up to its Terraform, then dropped before anything was created.

## Options

1. **Payment mails.** Gmail forwards them to SES in an AWS account of its own, S3 holds them until the Pi, told by SQS,
   has read and deleted them. Near real time. It needs a sixth AWS account, a certificate, alarms, a sandboxed parser
   for untrusted mail, and breaks when a provider rewrites its mail. The figures are notices, not final amounts, and
   some payments send none.
2. **The files the providers let their customers download.** The PayPay history, the card and account statements, in
   CSV. Nothing in AWS, nothing listening, final amounts, every payment, and the account's real balance. Not real time.

## Decision

Option 2. Nobody acts on an expense the minute it happens, so real time does not pay for a sixth account and a parser
of hostile input.

- **Read in the browser** (`apps/dashboard/src/energy/statements.js`): a folder is chosen, each file is recognised by
  its content. The name and card number in the card's file never leave the device; the Pi gets date, shop, amount, kind
  and the last balance (`apps/api/expenses.py`, admin surface only, `expenses.json` 0600 on the LUKS disk, in the
  encrypted nightly backup). Not in the offline copy, nor in presentation mode. The audit log has counts only.
- **No duplicates:** ids come from the content; importing a folder again adds only what is new. A statement that is not
  final is replaced by the final one.
- **One purchase, two files:** a card debit or a PayPay charge on the account is not counted when the file with the
  purchases is there (`energy/spending.js`).
- **The account** starts again from the bank's own balance when it is as recent as the one typed.

## Addition 2026-12-28: a watched folder (v1.104.0)

The dashboard, open in a tab on a computer, looks into a chosen folder every ten seconds, imports what is new and
deletes the file (`energy/watchFolder.js`). The card's file holds a name and part of a card number: leaving it around
is the larger risk, and the providers let it be downloaded again. A file is deleted only when it is a PayPay or SMBC file, every line was
understood, the Pi, asked again, has every item, and the file did not change meanwhile. Never in the public demo.
Rejected: a script or service on the computer (one more thing to install and keep running with access to the API) and
sending the raw files to the Pi (the name and card number would leave the computer).

## Consequences

- The figures are as old as the last import.
- A layout change shows as "lines not understood" or "ignored", never as a guess. The layouts were taken from published
  descriptions and samples; a real file may still differ.
- Two different purchases of the same amount on the same day, in two different card statements, count as one.
