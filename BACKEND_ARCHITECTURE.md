# Express runtime

server.js starts dist-server/server.cjs. server.ts composes HTTP, WebSocket handling, the static React bundle and a bounded durable-job runner. Use one application process pending cross-instance socket delivery. Job claims and scheduling transitions are coordinated in MySQL. Express routes call services using the mysql2 pool in server/db.ts. Private storage defaults to backend/uploads for compatibility; UPLOADS_ROOT can select an absolute persistent directory outside the application release. Process variables take priority over the project root .env. The backend directory is private storage only. The database baseline and ordered migrations live under database/.

The selected hPanel Node.js hosting target requires separate capability verification for incoming WebSockets and always-running jobs, plus persistent private document storage. The existing SSH/systemd deployment path targets a VPS. See DEPLOYMENT_GUIDE.md; successful build/HTTP startup alone does not establish production readiness on hPanel.

- middleware/rbac.ts verifies account status and token revocation. bookingAccess.ts checks ownership or provider assignment. Staff overrides use the admin router.
- services/bookingScope.ts constrains list, detail and tracking reads. services/bookingService.ts serializes new bookings by user, persists line items, links captured payments and dispatches after commit.
- services/invoice.ts derives totals from catalog prices. services/checkout.ts owns test gateway calls. The webhook uses the original body. Client success alone cannot settle a booking.
- services/privateFiles.ts checks supported signatures and download permissions. Existing uploads remain in place. Test old file links, admin authorization and proxy exclusions before switching traffic.
- realtime.ts authorizes delivery with the current database assignment. Multi-process delivery and high-load behavior require testing.

## Reliability and care packages

background_jobs stores unique jobs, leases, retries and terminal failures. Four worker slots allow slow gateway inquiries alongside safety and dispatch. Known orders rotate by last_reconciled_at so old unpaid orders cannot monopolize inquiries. Unknown gateway outcomes remain blocked for operator review. Metric snapshots retain process counters for 30 days.

care_packages owns one captured three-visit invoice. package_redemptions allocates that paid amount exactly in paise across three slots. Each visit receives one third of the ₹30 package fee and its own payment ledger entry. Cancellation returns the credit, and unused-value refunds require no active/reserved visits. Scheduling uses scheduled_start and a locked transition to requested before dispatch. The patient profile contains package purchase and redemption controls.

Patient services and SMTP transport are separated from auth orchestration. Admin accounts, catalog and booking overrides have dedicated modules. The frontend API facade reexports domain modules. Domain contexts narrow header and notification subscriptions, while the compatibility context still owns most orchestration.

Private writes can use AES-GCM encryption and a configured local scanner. Existing files remain readable in their original format. Authenticated downloads decrypt after access checks and audit completed delivery. Encryption keys, scanner deployment and file retention remain operational work.


## Local mock gateway

mockGateway validates the exact development/disposable database target before allowing simulated money state. Mock orders use mock_ IDs and pay_mock_ captures. checkout_intents.is_mock and payment_transactions.gateway_name=mock retain provenance. mock_checkout_reservations is separate from the retained sandbox reservations. Booking, package and refund operations enforce gateway scope and reuse their existing billing/ownership/idempotency checks. Production startup rejects mock configuration. External payment adapters and reconciliation cannot call their gateways while mock mode is active.


## Provider visit prescriptions and check-in proof

Migration 019 persists bookings.checkin_otp_verified_at, backfilled only from successful start-service OTP logs. The booking and direct-vitals write paths lock the current assignment and require that proof plus an active visit. Check-in retries preserve the service timer. Status aliases and returned audit milestones use persisted evidence.

visitPrescriptions authorizes exact visit assignment, owning patient or administrator booking-read permission before listing or reading prescription files. It enforces booking/member linkage, resolves current and legacy file metadata into private local storage, validates MIME signatures and audits reads. Authenticated no-store file APIs have both /api and /api/v1 aliases. The provider viewer uses authenticated blob fetches rather than private upload URLs.

ProviderVisitActionBar supplies the current database status action above measured navigation/safe-area insets or in a contained modal footer. The chart remains locked before OTP proof; autosave/manual saves are serialized and flush before closing or checking out. Completed audit views retain prescription viewing. See skills.md section 8 for modified files, verification evidence and deployment requirements.


## Unified provider workspace and clinical endpoint

Provider navigation has Home, Visits, Earnings and My Profile. The active execution view is embedded in Visits, with completed/cancelled filters; legacy active-visit and my-profile URLs resolve through frontend/src/navigation/providerRoutes.ts. Persisted check-in success automatically opens Record Vitals and invalidates visit caches.

GET/PUT /api/bookings/:bookingId/vitals (and /api/v1 aliases) are provider-assigned, check-in-gated clinical APIs. PUT normalizes form/numeric aliases using clinicalVitals.ts, saves to patient_vitals_history and returns the reloaded booking. Legacy direct POST and status writes use the same normalization. Migration 020 preserves microsecond autosave ordering; reads prefer current history over legacy booking snapshots. Save failures propagate to the editor instead of optimistic success.

Local source/backend release mismatch was confirmed by a 404 prescription route before restart and authenticated-route availability afterward. The server now exposes visit API capabilities in health metadata. Apply migrations before releasing, restart backend processes after source changes and verify readiness; see skills.md section 9 for evidence and limitations.


## Independent completion and read-only clinical state

Provider checkout OTP verification records only provider completion, using the same row-locked transaction as the normal dual-party flow. Patient completion must be submitted separately by the patient. Only both flags finalize status/service end, settle the visit and release queued work. Admin completion and earnings settlement also require both flags.

Patient completion immediately locks vitals/clinical writes, even if provider confirmation is pending. Provider-only completion leaves checked-in vitals editable until then. Frontend and backend use shared local permission helpers. The patient confirmation UI no longer tries to write provider vitals.

Visits use collapsed ProviderVisitCard headers across all filters. Expanding mounts only that visit's workspace or read-only summary; finished visits offer viewing controls only. See skills.md section 10 for the state table, changed files and test evidence.
