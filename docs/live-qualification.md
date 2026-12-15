# Live qualification

`scripts/live-qualification.mts` runs Didavero's main flows with a real AI engine on an isolated temporary workspace (never the configured user data) and fictional teaching context. It needs `npm run build` first (for the MCP server) and `--run-live` to authorise model calls:

```bash
npm run build
node --import tsx scripts/live-qualification.mts --run-live --engine=claude \
  [--subject="Tecnoloxía e Dixitalización"] [--course=2] [--territory=Galicia] \
  [--steps=curriculum,classroom,opposition,notes,exam] [--output=output/live-qualification-<date>]
```

Steps and their checks:

| Step | What runs | Checks |
| --- | --- | --- |
| curriculum | Structured extraction from official sources, fictional global review, activation | draft saved; assessment criteria and content present; no structural issues; activated |
| classroom | Programme research, full AI proposal | research saved with official sources; units generated; hours add up; every researched section written; ≥ 80 % criterion coverage; MD/DOCX/ODT/PDF exports carry AI metadata |
| opposition | As classroom, plus selection-call rules | call identified and cited; rules adopted; no call-rule issues after generation; PDF within the call's page limit |
| notes | Index proposal, approval, drafting of every section | every section drafted; DOCX/PDF/MD exports carry AI metadata |
| exam | Exam from those notes | five questions with solutions or options; exam, solutions and rubric PDFs and Moodle GIFT carry AI metadata |

A failing step is recorded in `receipt.json` with its job results and token usage; dependent steps are skipped and nothing is retried automatically by the harness (the app's own one automatic correction request still applies).

## Run of 2026-12-14/15 (Claude Code, subscription; default agent models)

Profile: 2.º ESO, Tecnoloxía e Dixitalización, Galicia, academic year 2026-2027. Local receipts and artifacts are under `output/live-qualification-2026-12-14/`, `output/live-qualification-2026-12-15-galicia/` and `output/live-qualification-2026-12-15-opposition/` (ignored by git; not supplied by a fresh clone).

### Final results

| Step | Result | Notes | Input / output tokens |
| --- | --- | --- | --- |
| curriculum | Pass | Decreto 156/2022 (DOG 26-09-2022), annex II, subject 23: 7 specific competences ("obxectivos da materia"), 19 assessment criteria for 2.º, 5 blocks, 33 contents. Applicability to 2026-2027 flagged for teacher verification. | 342 k / 13 k |
| classroom | Pass | 16-section structure from Galician norms, 70 h, criterion coverage 19/19, 40-page PDF. Research status `needsInformation`: timetable and school agreements are asked, not invented. | 3.6 M / 60 k |
| opposition | Pass | Call: Orde do 18 de febreiro de 2026 (DOG n.º 35), specialty 590019. Rules: 60 pages without annexes, Arial 12, double spacing, at least 15 units, 20 minutes defence, six required sections, all cited. 15 units, 70 h, coverage 19/19, no call-rule issues, 58-page PDF. | 1.6 M / 74 k |
| notes | Pass | Three sections of 434–540 words; no sources supplied, so the index states that it relies on the objective only. | 166 k / 9 k |
| exam | Pass | 3 multiple-choice and 2 short-answer questions, 10 points; four exports with AI metadata. | 54 k / 4 k |

Notes and exam ran on the first workspace, whose curriculum used the state-wide profile (see defect 2); they do not depend on the curriculum. Input tokens include cached context.

### Defects found and fixed during the run

1. **Literal curriculum text was unreachable.** Claude Code's WebFetch returns summaries and quotations of up to 125 characters, so the curriculum agent correctly refused to transcribe the annex. Added the MCP tool `leer_documento_oficial` (`server/officialDocuments.ts`), restricted to admitted official domains and public addresses, for the curriculum and research agents.
2. **Subject creation dropped `comunidad` and `permisos`** through the API. The UI sets the territory later through an update, so users were not affected; the harness got a state-wide profile (RD 217/2022) and default permissions.
3. **Researched call rules citing `pageNotes` were rejected**, losing the whole opposition research report.
4. **Curriculum validation errors did not name the field.** The agent guessed and shortened the wrong fields twice. Errors now include field, element index, length and limit; afterwards the agent fixed the right field on its first correction.
5. **Relations without `notes` were rejected** although the extraction task allows omitting notes.
6. **Galicia's "obxectivos da materia" were classified as stage objectives**, leaving criteria without a parent competence. The task now classifies by function.
7. **The opposition PDF was 74 pages against a 60-page limit** and three required sections were reported missing because research named them differently. A page limit now enables compact curriculum references (49 pages for the same content), generation receives a word budget (`programmeWordBudget`, calibrated on this run) and research titles the outline with the call's required section names. Rerun: 58 pages, no issues.

### Limits

- One run of one engine on one profile and one subject. Other territories, stages, vocational modules and engines (Codex, OpenCode) were not exercised live in this run.
- The fictional "teacher review" activates the curriculum globally; it does not verify legal completeness or the literal accuracy of each element against the bulletin.
- Passing checks are structural (hours, coverage, presence of sections, page count, metadata). They do not establish pedagogical quality, legal applicability or acceptance by a tribunal.
- The page count covers the whole PDF, including the app's annexes; a call that excludes annexes therefore gets a stricter check than it requires.
- The ordinary test suite does not run this harness.
