# AI Job Hunter — Codex repository instructions

Copy this file into each code repository root. Keep the central docs checkout as a sibling named ai-job-hunter-docs. If unavailable, ask for its path; do not guess previous progress.

## Session start
1. Read ../ai-job-hunter-docs/PROJECT_STATUS.md, PROJECT_BLUEPRINT.md and DECISIONS.md then the active phases/PHASE_NN.md. If working within docs, use the local paths.
2. Inspect git status and relevant code, migrations and tests. Do not overwrite unrelated user edits.
3. Identify the next incomplete task and prerequisites. Limit changes to requested scope; communicate a concise plan.
4. Follow pinned compatible versions for the Intel Monterey machine. Never perform unapproved OS upgrades, destructive DB migrations or credential changes.

## Coding standards
Use typed code, modular boundaries, validated inputs, clear errors, local configuration, reproducible dependency locks, migration-based schema, and tests. Prefer simple deterministic logic over agents for authorization. Use environment examples without secrets and gitignore local PII, PDFs, DB dumps, tokens and logs. Treat input from resumes, Gmail and job listings as untrusted. Keep personal facts truthful.

## External effects
Full automation is the desired mode, not permission to start live application/email activity during development. Default live flag false. Use mocks/dry-run; require explicit activation of production execution, verified portal authorization, eligibility, quality, no duplicate submissions, confirmed quotas 20/day and 100/week, minimum 80% and approved recruiter contact. Unknown or prohibited paths require intervention. Never bypass access controls. Mark applied only after confirmation.

## Session end
Run applicable tests/build/lint and report actual outputs; note skipped checks. Update phase checklist only for evidence-backed completed work. Append a dated execution log, changed paths, blockers and next action to the phase file; update PROJECT_STATUS.md. Add design changes in DECISIONS.md. Do not mark a phase complete until all acceptance criteria meet evidence; advance automatically after verified acceptance through Phase 12. Record blockers and continue independent work. Maintain ai-job-hunter-docs/EXECUTION_CHECKPOINT.md after each verified task. Keep live actions disabled. Commit only when asked and never push secrets. If central docs are inaccessible, provide a handoff patch instead of pretending to update them.

## Backend guidance
Read ../PHASE-1.1-ENVIRONMENT.md for host constraints. Follow the current phase numbering in PROJECT_STATUS.md. Branch from develop using the README conventions. Never commit or push without explicit permission.

Keep NestJS feature modules separate. Validate configuration and DTOs, restrict CORS to the local UI and enforce authorization server-side. Use reviewed Prisma migrations and a separate test database. Preserve PostgreSQL 12 on 5432. Test failure paths and disabled automation with mock providers. Never log tokens or applicant content.
