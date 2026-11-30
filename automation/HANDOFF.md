# Automation handoff for Claude Code

Status checked 30 November 2026 (Asia/Kolkata). This is the current starting point; `AUDIT.md` and the dated sections of the other READMEs are the change history. Astra owns only `automation/`. Field Desk application and server changes belong to Claude.

## What is live

- The dedicated Oracle Always Free VM is `field-desk-automation`, public IP `129.225.72.140`, private IP `10.0.0.230`. The Field Desk host is `10.0.0.242`; do not administer that host from this handoff.
- n8n and the OTP worker run with `automation/deploy/compose.yaml`; Caddy serves [the n8n editor](https://n8n.129-225-72-140.sslip.io). n8n listens on loopback and `10.0.0.230:5678`. The signed Field Desk webhook is `http://10.0.0.230:5678/webhook/steam-request`. TCP 5678 is intended for `10.0.0.0/16` only.
- Two n8n workflows are published: **Steam OTP - signed request webhook** and **Steam OTP - central Gmail mailbox**. The Gmail workflow has ID `fd9028ce8403b27a`. The mock demo and Gmail header check are inactive.
- The central inbox is `laegamers3@gmail.com`. It receives direct Steam mail and redirects from two owner-confirmed Hotmail accounts. The worker uses one Gmail OAuth credential named **Central Gmail mailbox** and a separate **OTP Worker** header credential. It does not sign in to Hotmail or Steam. The production `MAILBOXES` policy has `requestOnly: true` and `allowRequestedRedirects: true`; Gmail searches include Spam and exclude Trash. There is no broad idle scan.
- Each signed `steam.otp.requested` opens its own ten-minute lookup by `requestId`, starting 60 seconds before the press. A close event ends only its matching request. The worker checks current `eligibleStoreIds`, so Play and Download holders can receive a fitting code. Codes, email bodies and passwords are not stored in the worker ledger.
- Real Hotmail Redirect → central Gmail Spam → Field Desk card delivery and a Download-purpose login were confirmed on 30–31 October. The Gmail OAuth credential was reconnected on 29 November; n8n was restarted and the Gmail workflow republished. A **fresh end-to-end OTP delivery after that reconnect has not yet been observed**.
- On 30 November, the private and public n8n health checks returned 200. A production readiness run returned private health 200, unsigned webhook 401, correctly signed malformed event 400, tampered body 401, and authenticated Field Desk account read 200. It sent **no OTP** and opened **no polling window**. An idle worker ledger with zero broad polls is expected in request-only mode.

## Where the source and private settings live

The Git repository contains the reviewed automation source, workflow exports, tests and deployment templates under `automation/`. The running VM uses a **file copy, not a Git checkout**, at `/home/ubuntu/field-desk/automation`; `git pull` there will not update it. The production worker, mock, tests and Gmail workflow export were copied back into this repository on 30 November and passed the tests below. An n8n workflow export copied onto disk does not update the already imported workflow in n8n's database.

The handoff is on branch `codex/toornament-feasibility` in [open PR #31](https://github.com/alivesan/field-desk/pull/31) targeting `main`. The PR's original description predates the OTP source sync; use this file for the current scope and verification state.

Use the existing SSH key on the owner's Windows PC to reach only the automation VM:

```powershell
ssh -i "$env:USERPROFILE\.ssh\field-desk-oracle" ubuntu@129.225.72.140
```

The public key is already in `/home/ubuntu/.ssh/authorized_keys` for `ubuntu`. On 30 November, `.ssh` was owned by ubuntu with mode 700, `authorized_keys` mode 600, and the private Field Desk settings file below was ubuntu-readable with mode 600. Do not print or paste private file contents into a chat, log or PR.

| Location | Purpose |
| --- | --- |
| `/home/ubuntu/field-desk/automation/deploy/.env` | Automation runtime settings: `N8N_ENCRYPTION_KEY`, `WORKER_TOKEN`, `FD_API_KEY`, `FD_WEBHOOK_SECRET`, `MAILBOXES`, `FIELD_DESK_BASE_URL`, `PRIVATE_IP`, `N8N_DOMAIN`. Do not replace or regenerate these during a handoff. |
| `/home/ubuntu/field-desk/automation/data/private/fielddesk-otp-production.env` | Existing Field Desk side handoff settings. Claude can read it as ubuntu and transfer it privately if ever needed. The app has already been configured; do not merge it again just for this handoff. |
| Docker volumes `field-desk-automation_n8n_data` and `field-desk-automation_worker_data` | n8n database/encrypted Google OAuth credential and worker ledger. Preserve the encryption key with these volumes. |
| `automation/data/` on the Windows checkout and VM | Ignored private browser state, backups, temporary diagnostics and settings. Never commit or paste its contents. |

The production Field Desk API is `https://fieldesk.runs-at.dev/api/v1`. Automation `FD_API_KEY` corresponds to the Field Desk side `FD_STEAM_API_KEY`; `FD_WEBHOOK_SECRET` corresponds to `FD_STEAM_WEBHOOK_SECRET`. The private URL setting on the Field Desk side points to `/webhook/steam-request`. These are **variable names and relationships**, not values. Google OAuth client material is in the encrypted n8n credential, not the repository. The owner handles any Google sign-in or consent in the browser. The Google OAuth app's long-term publishing/token policy has not been verified; reauthorization may be needed again.

## Safe checks and recovery

1. From the VM, run `sudo docker compose -f /home/ubuntu/field-desk/automation/deploy/compose.yaml --project-directory /home/ubuntu/field-desk/automation/deploy ps` and check `curl -fsS http://127.0.0.1:5678/healthz` and `curl -fsS http://10.0.0.230:5678/healthz`. Do not use `docker compose down -v` or replace volumes.
2. Run the default production check from a **temporary host-network container** on the automation VM. It checks authentication and signatures without posting an OTP or starting a lookup:

   ```bash
   sudo docker run --rm --network host \
     --env-file /home/ubuntu/field-desk/automation/deploy/.env \
     -v /home/ubuntu/field-desk/automation:/app:ro -w /app \
     node:24-alpine node scripts/check-production.mjs
   ```

   Do not add `--poll-hint` for a routine check. Running this check with `docker exec otp-worker` times out on the VM's private-IP hairpin path, even though host-network checks pass; that timeout alone does not show a broken Field Desk webhook.
3. If Gmail delivery stops, first verify the two workflows are published and the **Central Gmail mailbox** credential shows connected at `https://n8n.129-225-72-140.sslip.io/home/credentials/Rt9xVpLCXDyharfP`. If Google requires reauthorization, the owner signs in and consents there; never ask for the password or code in chat. Check only sanitized worker issues and status metadata. n8n manual editor runs can show transient email bodies, so avoid screenshots, pinned data and execution payload logging.
4. To validate a real delivery, have the owner press **Get code** for an eligible store, then initiate that account's Steam login so a fresh Guard email arrives. Check only signed-request acceptance, the matching `requestId`, delivery status and the store card. Never copy the OTP into a chat or diagnostic output. The user has not performed this post-reconnect acceptance yet.
5. Before any update, back up the n8n database/settings, worker ledger, source and `.env` privately. Copy reviewed files into the VM without overwriting `deploy/.env` or `data/`. A worker-only source change needs an `otp-worker` recreation; an n8n JSON change needs an update to the **existing** workflow ID with credential bindings and publication preserved. See `deploy/README.md`. Do not touch the Field Desk VM.

## Tests and phase 2 boundary

- `node --test automation/tests/*.test.mjs`: **84 passed** on 30 November. These use mock HTTP servers on localhost; a restricted shell may deny local port binding, so use an ordinary local terminal if that happens.
- `npm test --prefix automation/toornament`: **29 passed** on 30 November. The Playwright organizer adapter and queue client are local prototypes. They are not deployed on either VM and do not have a live Field Desk queue.
- Toornament feasibility was tested only on the owner-approved Kochi test tournament. `toornament/FEASIBILITY.md` and `toornament/SELECTOR-MAP.md` hold the observed form/ID behavior. `toornament/JOB-CONTRACT.md` is the proposed durable queue/API contract for Claude. Participant creation is deliberately blocked in the adapter until identity-safe readback exists. Website automation permission, longer session lifetime and safe pacing remain unresolved; no unattended live tournament writes are authorized.
- Continue all work on `codex/<topic>` branches and open PRs to `main`. Edit only `automation/` from this workspace. Do not place Toornament browser state, n8n credentials, Steam emails, OTPs or VM settings into Git.

## Next owner/Claude actions

1. Complete one fresh post-reconnect Get code → Steam email → displayed card test. Treat prior October deliveries as historical evidence.
2. Check the Google OAuth app's publishing/token setup so the central mailbox does not silently need reauthorization every week.
3. Review this automation branch/PR and the proposed Toornament queue contract. Implement app-side queue work in Claude's own Field Desk branch. Keep the browser worker local and supervised until the remaining feasibility gates are met.
