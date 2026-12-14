# Marking AI-generated content in exports

Exports of content in which generative AI took part carry a machine-readable marker in the file format's own metadata. Readers see no change unless the visible notice is enabled. The implementation is `server/aiProvenance.ts`.

## When content counts as AI-assisted

| Content | Marked when |
| --- | --- |
| Notes | Always, unless the document was imported and every section still matches the imported original (`original/secciones/`). Teacher edits also break the match, so the marker says "generated or modified", never that everything came from AI. |
| Exams (PDF, DOCX, ODT, GIFT) | Always: every question is produced by an agent, including **Añadir pregunta**. |
| Teaching programmes | When the programme has applied any model result (full proposal or unit help, recorded in `appliedJobs`) or adopted a researched outline. A programme written entirely by hand is not marked. |

## Markers by format

| Format | Marker |
| --- | --- |
| DOCX | Custom document properties `AIGenerated=true`, `AIDisclosure` and `Generator` (`docProps/custom.xml`, visible in Word under File → Info → Properties → Advanced properties). |
| ODT | User-defined metadata with the same names (`meta.xml`, visible in LibreOffice under File → Properties → Custom properties). |
| PDF | Document description (Info `Subject` and XMP `dc:description`) and keywords including `ai-generated` (Info `Keywords` and XMP `pdf:Keywords`), written by Typst. |
| Markdown | YAML front matter with `generator`, `ai_generated: true` and `ai_disclosure`. |
| Moodle GIFT | `//` comment lines at the top, which Moodle ignores on import. |

The disclosure text is: *Contiene contenido generado o modificado con inteligencia artificial generativa (Didavero).*

## Visible notice

**Ajustes → General → Contenido generado con IA** adds that sentence, after a horizontal rule, at the end of exported notes, exams (each of exam, answer key and rubric) and programmes. It is off by default because the documents are usually edited and adopted by the teacher, and a notice on a student exam is a teaching decision. The metadata are added regardless of this setting.

## Limits

There is no settled standard for marking AI-generated text. These markers are plain metadata: they are not a C2PA manifest or a watermark, and any editor, converter or "remove personal information" tool can strip them. Copying text out of a document loses them. They identify the tool's involvement, not which passages were generated or how much the teacher reviewed.

Whether, and how, Article 50 of the EU AI Act applies to a particular distribution or use (provider or deployer role, editorial responsibility, public-interest publication) remains a legal assessment. The marker is a technical measure that supports that assessment; it does not certify conformity.

## Tests

`tests/ai-provenance.test.ts` exports real DOCX, ODT, PDF (both the default and the uniform presentation templates), Markdown and GIFT files and checks each marker, the opt-in visible notice and that hand-written programmes stay unmarked.
