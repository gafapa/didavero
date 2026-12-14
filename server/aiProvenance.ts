// Machine-readable marking of exported content made with generative AI.
//
// Didavero lets a configured AI engine generate or rewrite notes, exams and programme sections. Exports from documents
// in which AI took part carry a marker in the format's own metadata, so other software can detect it without changing
// what readers see: Office custom properties (DOCX), user-defined metadata (ODT), PDF document info and XMP
// (description and keywords), YAML front matter (Markdown) and a header comment (Moodle GIFT). A visible notice is
// optional (application settings). There is no settled standard for marking AI-generated text; these markers do not
// claim C2PA or watermark conformity, and any file editor can remove them.
import fs from 'node:fs/promises';
import JSZip from 'jszip';
import packageJson from '../package.json';

export interface AiProvenance {
  /** AI generated or modified at least part of the content. */
  aiAssisted: boolean;
  /** Add a visible sentence to the document as well as the metadata. */
  visibleNotice: boolean;
}

export const AI_KEYWORD = 'ai-generated';
export const AI_GENERATOR = `Didavero ${packageJson.version}`;
export const AI_DISCLOSURE = 'Contiene contenido generado o modificado con inteligencia artificial generativa (Didavero).';
export const AI_VISIBLE_NOTICE = `*${AI_DISCLOSURE}*`;

/** Typst `set document` fields baked into the generated template. */
export function typstDocumentFields(provenance: AiProvenance | undefined, keywords = '()') {
  if (!provenance?.aiAssisted) return `keywords: ${keywords}`;
  return `keywords: ${keywords} + ("${AI_KEYWORD}", "Didavero"), description: "${AI_DISCLOSURE}"`;
}

/** Visible notice appended at the end of the Markdown body when enabled. */
export function withVisibleNotice(markdown: string, provenance: AiProvenance | undefined) {
  return provenance?.aiAssisted && provenance.visibleNotice ? `${markdown.trimEnd()}\n\n---\n\n${AI_VISIBLE_NOTICE}\n` : markdown;
}

/** YAML front matter for Markdown exports (also understood by Pandoc, Obsidian and static site generators). */
export function markdownFrontMatter(provenance: AiProvenance | undefined) {
  if (!provenance?.aiAssisted) return '';
  return `---\ngenerator: "${AI_GENERATOR}"\nai_generated: true\nai_disclosure: "${AI_DISCLOSURE}"\n---\n\n`;
}

/** GIFT supports `//` comment lines, which Moodle ignores on import. */
export function giftComment(provenance: AiProvenance | undefined) {
  return provenance?.aiAssisted ? `// ${AI_DISCLOSURE}\n// generator: ${AI_GENERATOR}; ai_generated: true\n\n` : '';
}

const xml = (value: string) => value.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]!));

/** Add the marker to the metadata of a DOCX or ODT file in place. */
export async function markOfficeFile(filename: string, format: 'docx' | 'odt', provenance: AiProvenance | undefined) {
  if (!provenance?.aiAssisted) return;
  const zip = await JSZip.loadAsync(await fs.readFile(filename));
  const properties: [string, string][] = [['AIGenerated', 'true'], ['AIDisclosure', AI_DISCLOSURE], ['Generator', AI_GENERATOR]];
  if (format === 'docx') {
    const path = 'docProps/custom.xml', existing = await zip.file(path)?.async('string');
    const names = new Set([...(existing ?? '').matchAll(/name="([^"]+)"/g)].map(match => match[1]));
    let pid = Math.max(1, ...[...(existing ?? '').matchAll(/pid="(\d+)"/g)].map(match => Number(match[1])));
    const added = properties.filter(([name]) => !names.has(name)).map(([name, value]) =>
      `<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="${++pid}" name="${name}"><vt:lpwstr>${xml(value)}</vt:lpwstr></property>`).join('');
    zip.file(path, existing
      ? existing.replace('</Properties>', `${added}</Properties>`)
      : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">${added}</Properties>`);
    const types = await zip.file('[Content_Types].xml')!.async('string');
    if (!types.includes('/docProps/custom.xml')) zip.file('[Content_Types].xml', types.replace('</Types>', '<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/></Types>'));
    const rels = await zip.file('_rels/.rels')!.async('string');
    if (!rels.includes('docProps/custom.xml')) zip.file('_rels/.rels', rels.replace('</Relationships>', '<Relationship Id="rIdDidaveroCustom" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/></Relationships>'));
  } else {
    const meta = await zip.file('meta.xml')?.async('string');
    if (!meta) throw new Error('El documento ODT no tiene metadatos.');
    const added = properties.filter(([name]) => !meta.includes(`meta:name="${name}"`)).map(([name, value]) => `<meta:user-defined meta:name="${name}">${xml(value)}</meta:user-defined>`).join('');
    zip.file('meta.xml', meta.includes('</office:meta>') ? meta.replace('</office:meta>', `${added}</office:meta>`) : meta.replace(/<office:meta\s*\/>/, `<office:meta>${added}</office:meta>`));
  }
  // Same rewrite as the other Office post-processing steps (JSZip keeps the entry order, mimetype first).
  await fs.writeFile(filename, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
}
