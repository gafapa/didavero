import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { legalPages } from './legal.mjs';

const source = path.dirname(fileURLToPath(import.meta.url));
const output = path.resolve(source, '../output/didavero-site');
const config = JSON.parse(await fs.readFile(path.join(source, 'site.config.json'), 'utf8'));
const release = JSON.parse((await fs.readFile(path.join(source, 'releases.json'), 'utf8')).replace(/^\uFEFF/, ''));
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const text = (language, es, en) => language === 'es' ? es : en;
const url = (language, slug = '') => `${language === 'en' ? '/en' : ''}/${slug ? `${slug}/` : ''}`;
// Se genera desde cero para que no queden páginas ni descargas de versiones anteriores
await fs.rm(output, { recursive: true, force: true });
await fs.mkdir(output, { recursive: true });
await fs.cp(path.join(source, 'assets'), path.join(output, 'assets'), { recursive: true });
await fs.copyFile(path.join(source, 'site.css'), path.join(output, 'assets/site.css'));
await fs.copyFile(path.join(source, 'site.js'), path.join(output, 'assets/site.js'));
const pages = [];
if (config.previewDownload) {
  const filename = path.basename(config.previewDownload.path);
  const artifact = await approvedArtifact(config.previewDownload, filename);
  await fs.mkdir(path.join(output, 'downloads'), { recursive: true });
  // Enlace duro: la descarga pública no ocupa espacio extra en disco (copia si el sistema no lo admite)
  await fs.link(artifact, path.join(output, 'downloads', filename)).catch(() => fs.copyFile(artifact, path.join(output, 'downloads', filename)));
  await fs.writeFile(path.join(output, 'downloads', `${filename}.sha256`), `${config.previewDownload.sha256}  ${filename}\n`);
}
await fs.copyFile(path.resolve(source, '../LICENSE'), path.join(output, 'LICENSE.txt'));

// Una única copia por versión en .cache/downloads/, descargada de la release de GitHub aprobada.
// Si el archivo de caché no coincide con el SHA-256 aprobado, se vuelve a descargar; nunca se publica otro.
async function approvedArtifact(download, filename) {
  const cacheDirectory = path.resolve(source, '../.cache/downloads');
  const cached = path.join(cacheDirectory, `${config.version}-${filename}`);
  const digest = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex');
  if (await digest(cached).catch(() => null) === download.sha256) return cached;
  await fs.rm(cacheDirectory, { recursive: true, force: true }); // descarta versiones anteriores
  await fs.mkdir(cacheDirectory, { recursive: true });
  console.log(`Downloading approved artifact ${download.url}`);
  const response = await fetch(download.url);
  if (!response.ok) throw new Error(`Approved artifact download failed: HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(data).digest('hex') !== download.sha256) throw new Error('Download checksum differs from the approved site configuration.');
  await fs.writeFile(cached, data);
  return cached;
}

function shell(language, title, body, slug = '') {
  const t = (es, en) => text(language, es, en);
  const legal = legalPages(language, config);
  const canonical = `${config.origin}${url(language, slug)}`;
  pages.push({ language, slug, canonical });
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · Didavero</title><meta name="description" content="${t('Prepara apuntes, exámenes y programaciones con IA, tus fuentes y tu revisión. Descarga Didavero.', 'Prepare notes, exams and teaching programmes with AI, your sources and your review. Download Didavero.')}"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; script-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'"><link rel="canonical" href="${canonical}"><link rel="alternate" hreflang="es" href="${config.origin}${url('es', slug)}"><link rel="alternate" hreflang="en" href="${config.origin}${url('en', slug)}"><link rel="icon" href="/assets/mark.svg" type="image/svg+xml"><link rel="stylesheet" href="/assets/site.css"><meta property="og:title" content="${escape(title)} · Didavero"><meta property="og:type" content="website"><meta property="og:url" content="${canonical}"><meta property="og:image" content="${config.origin}/assets/overview.png"></head><body><a class="skip" href="#main">${t('Ir al contenido', 'Skip to content')}</a><header class="frame header"><a class="brand" href="${url(language)}"><img src="/assets/mark.svg" width="32" height="32" alt="">Didavero</a><nav aria-label="${t('Principal', 'Main')}"><a href="${url(language)}#workspace">${t('La app', 'The app')}</a><a href="${url(language)}#downloads">${t('Descargar', 'Download')}</a><a href="${url(language, 'ai')}">${t('IA y privacidad', 'AI and privacy')}</a><a href="${url(language === 'es' ? 'en' : 'es', slug)}" lang="${language === 'es' ? 'en' : 'es'}">${language === 'es' ? 'English' : 'Español'}</a></nav></header>${body}<footer class="frame footer"><div><a class="brand" href="${url(language)}">Didavero</a><p>${t('Tu criterio da forma a la clase.', 'Your judgement shapes the lesson.')}</p></div><nav aria-label="${t('Información legal y contacto', 'Legal information and contact')}">${legal.map(page => `<a href="${url(language, page.slug)}">${page.title}</a>`).join('')}<a href="${config.repository}" rel="noreferrer">GitHub</a></nav><p class="small">© 2026 ${escape(config.owner.name)} · ${t('Sin cookies de seguimiento. Estadísticas técnicas desde registros del servidor.', 'No tracking cookies. Technical statistics derived from server logs.')}</p></footer><script src="/assets/site.js" defer></script></body></html>`;
}

function homepage(language) {
  const t = (es, en) => text(language, es, en);
  const workflows = [
    ['notes', t('Apuntes', 'Notes'), t('De tus fuentes a una explicación que puedes editar, revisar y exportar.', 'Turn your sources into explanations you can edit, review and export.'), 'overview.png'],
    ['exams', t('Exámenes', 'Exams'), t('Prepara preguntas, rúbricas y versiones adaptadas con revisión docente.', 'Prepare questions, rubrics and adapted versions with teacher review.'), 'exams.png'],
    ['programmes', t('Programaciones', 'Programmes'), t('Relaciona currículo, unidades, actividades y evaluación en un mismo proyecto.', 'Connect curriculum, units, activities and assessment in one project.'), 'programmes.png'],
  ];
  const publicAssets = release.assets.filter(asset => /\.(exe|dmg|AppImage)$/.test(asset.name));
  const preview = config.previewDownload;
  const downloadLabel = t('Descargar para Windows', 'Download for Windows');
  return shell(language, t('Prepara tu próxima clase', 'Prepare your next lesson'), `<main id="main"><section class="frame hero sheet"><div class="hero-copy"><h1 class="motion">${t('Tu clase,<br>bien preparada.', 'Your next class,<br>well prepared.')}</h1><p class="lead motion">${t('Apuntes, exámenes y programaciones. Tus fuentes y tu criterio, con una ayuda de IA que puedes revisar.', 'Notes, exams and teaching programmes. Your sources and judgement, with AI assistance you can review.')}</p><div class="hero-actions motion"><a class="button" href="#downloads">${downloadLabel} <span aria-hidden="true">↗</span></a><a class="plain" href="#workspace">${t('Ver cómo funciona', 'Explore the workspace')}</a></div><p class="small motion">${t('Aplicación de escritorio. IA con tu propio motor y cuenta.', 'Desktop application. AI through your own engine and account.')}</p></div><figure class="hero-figure motion"><img src="/assets/overview.png" width="1440" height="900" alt="${t('Interfaz de Didavero con un proyecto docente de demostración', 'Didavero interface with a demonstration teaching project')}"><figcaption>${t('Didavero en desarrollo · entorno de demostración', 'Didavero in development · demonstration workspace')}</figcaption></figure></section>
  <section id="workspace" class="frame workspace"><div class="section-heading"><h2 class="motion">${t('Una base. Tu manera.', 'One base. Your way.')}</h2><p class="motion">${t('El trabajo empieza en tus fuentes y en el currículo. Tú decides cómo termina en el aula.', 'Start with your sources and curriculum. You decide how it reaches the classroom.')}</p></div><div class="workflow-controls" role="group" aria-label="${t('Explorar los espacios de trabajo', 'Explore the workspaces')}">${workflows.map(([id, name]) => `<button type="button" data-workflow="${id}" aria-pressed="${id === 'notes'}">${name}</button>`).join('')}</div><div class="workflow-pages">${workflows.map(([id, name, description, image]) => `<article id="workflow-${id}" class="workflow sheet motion" data-panel="${id}"><div><h3>${name}</h3><p>${description}</p></div><img src="/assets/${image}" width="1440" height="900" loading="lazy" alt="${t(`Espacio de ${name.toLowerCase()} en la versión de demostración de Didavero`, `${name} workspace in the demonstration version of Didavero`)}"></article>`).join('')}</div><p class="small">${t('Las capturas muestran la versión preliminar. Consulta la versión y funciones de cada descarga.', 'Screenshots show the preview version. Check each download’s version and features.')}</p></section>
  <section class="frame source-sheet sheet"><div class="source-copy"><h2 class="motion">${t('Del currículo a la clase.', 'From curriculum to class.')}</h2><p class="lead motion">${t('Organiza las referencias en un árbol, mueve ramas y conecta unidades y actividades con lo que necesitas enseñar.', 'Organise references in a tree, move branches and connect units and activities to what you need to teach.')}</p><p>${t('La investigación propone la estructura. La versión activa conserva lo revisado. Las nuevas decisiones se preparan en un borrador.', 'Research proposes the structure. The active version retains reviewed work. New decisions are prepared in a draft.')}</p></div><figure class="motion"><img src="/assets/curriculum.png" width="1440" height="900" loading="lazy" alt="${t('Árbol curricular de Didavero con competencias y criterios de un ejemplo', 'Didavero curriculum tree with example competences and criteria')}"><figcaption>${t('Fuentes, jerarquías y versiones bajo tu control.', 'Sources, hierarchies and versions under your control.')}</figcaption></figure></section>
  <section class="frame responsibility"><div class="section-heading"><h2 class="motion">${t('La última palabra es tuya.', 'The last word is yours.')}</h2><p class="motion">${t('La IA propone. El docente contrasta, modifica y decide qué utilizar.', 'AI proposes. The teacher checks, edits and decides what to use.')}</p></div><div class="reading-columns"><article class="motion"><h3>${t('Tus archivos, en tu equipo', 'Your files, on your computer')}</h3><p>${t('Los proyectos se guardan localmente. Al usar IA, el contenido necesario puede enviarse al proveedor que configures. Revisa su política y evita datos personales del alumnado.', 'Projects are saved locally. Using AI may send the necessary content to your configured provider. Check its policy and avoid learners’ personal data.')}</p><a href="${url(language, 'privacy')}">${t('Conoce el recorrido de los datos', 'Understand where data goes')} ↗</a></article><article class="motion"><h3>${t('Fuentes que hay que contrastar', 'Sources need checking')}</h3><p>${t('Las referencias ayudan a revisar, pero no garantizan que una respuesta sea correcta ni que una programación cumpla una convocatoria. Verifica siempre la normativa aplicable.', 'References support review but do not guarantee correct answers or compliance with a selection call. Always check the applicable official rules.')}</p><a href="${url(language, 'ai')}">${t('Qué hace la IA y cuáles son sus límites', 'What AI does and where its limits are')} ↗</a></article></div></section>
  <section id="downloads" class="frame download-sheet sheet"><div><h2 class="motion">${t('Prepara la próxima.', 'Prepare the next one.')}</h2><p class="lead motion">${t('Descarga la app y empieza con un proyecto de prueba.', 'Download the app and start with a test project.')}</p><p>${t('Necesitarás instalar y configurar Claude Code, Codex u OpenCode. Los modelos, suscripciones y consumos de IA dependen del proveedor que elijas.', 'Install and configure Claude Code, Codex or OpenCode. Models, subscriptions and AI usage depend on your chosen provider.')}</p></div><div class="download-options">${preview ? `<a class="button download" href="${preview.path}">${downloadLabel} ↗<span>${config.version} · ${config.version.includes('-') ? t('Portable · versión preliminar', 'Portable · preview release') : t('Portable · versión estable', 'Portable · stable release')} · ${Math.ceil(preview.size / 1048576)} MB</span></a><p class="small">${t('Windows x64. No requiere instalación. Conserva copias de tus proyectos. Esta distribución no incorpora una firma de código verificada; comprueba el origen y la suma SHA-256 antes de ejecutarla.', 'Windows x64. No installation required. Back up your projects. This distribution does not include a verified code signature; check the source and SHA-256 checksum before running it.')}</p><details><summary>${t('Verificar la descarga', 'Verify the download')}</summary><p class="small">SHA-256</p><code class="checksum">${preview.sha256}</code></details>` : `<p>${t('Estamos preparando la primera descarga con el nombre Didavero.', 'The first download bearing the Didavero name is being prepared.')}</p>`}
  <details class="older"><summary>${t('Versiones anteriores: Windows, macOS y Linux', 'Older releases: Windows, macOS and Linux')}</summary><p class="small">${t('Apuntes IA 0.6.0 es la versión pública anterior. No incluye todas las funciones mostradas en esta página.', 'Apuntes IA 0.6.0 is the previous public release. It does not include every feature shown on this page.')}</p><ul>${publicAssets.map(asset => `<li><a href="${escape(asset.url)}" rel="noreferrer">${asset.name}</a> · ${Math.ceil(asset.size / 1048576)} MB</li>`).join('')}</ul><a href="${release.url}" rel="noreferrer">${t('Notas de la versión anterior', 'Older release notes')} ↗</a></details><p class="small"><a href="${url(language, 'terms')}">${t('Condiciones de uso', 'Terms of use')}</a> · <a href="${config.repository}" rel="noreferrer">${t('Código y versiones', 'Code and releases')}</a></p></div></section>
  <section class="frame faq"><h2 class="motion">${t('Antes de empezar.', 'Before you start.')}</h2><div>${[
    [t('¿La IA está incluida?', 'Is AI included?'), t('No. Didavero utiliza las herramientas y cuentas que tú configures. Consulta sus costes y límites antes de lanzar trabajos.', 'No. Didavero uses the tools and accounts you configure. Check their costs and limits before starting jobs.')],
    [t('¿Funciona sin Internet?', 'Does it work offline?'), t('El almacenamiento y la edición son locales. La generación depende del proveedor configurado; la investigación web, las descargas y otros recursos externos necesitan conexión.', 'Storage and editing are local. Generation depends on your configured provider; web research, downloads and other external resources need a connection.')],
    [t('¿Puedo usar datos de alumnos?', 'Can I use learner data?'), t('Empieza con datos ficticios o anonimizados. Antes de tratar datos personales, tu centro debe valorar la base jurídica, los proveedores, las transferencias y los riesgos.', 'Start with fictional or anonymised data. Before processing personal data, your institution must assess legal basis, providers, transfers and risks.')],
    [t('¿Dónde comunico un fallo?', 'Where do I report a problem?'), t('Escribe a pablo@didavero.com o abre una incidencia en GitHub. Indica versión y pasos, y utiliza un ejemplo sin información confidencial.', 'Email pablo@didavero.com or open a GitHub issue. Include the version and steps, using an example without confidential information.')],
  ].map(([question, answer]) => `<details class="motion"><summary>${question}</summary><p>${answer}</p></details>`).join('')}</div></section></main>`);
}

for (const language of ['es', 'en']) {
  const root = path.join(output, language === 'en' ? 'en' : '');
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, 'index.html'), homepage(language));
  for (const page of legalPages(language, config)) {
    const directory = path.join(root, page.slug);
    await fs.mkdir(directory, { recursive: true });
    const t = (es, en) => text(language, es, en);
    const body = `<main id="main" class="frame legal sheet"><a href="${url(language)}">← ${t('Volver a Didavero', 'Back to Didavero')}</a><h1>${page.title}</h1><p class="small">${t('Última actualización', 'Last updated')}: ${config.updated}</p><nav class="contents" aria-label="${t('En esta página', 'On this page')}">${page.sections.map(([title], index) => `<a href="#section-${index}">${title}</a>`).join('')}</nav>${page.sections.map(([title, content], index) => `<section id="section-${index}"><h2>${title}</h2><p>${escape(content).replaceAll('pablo@didavero.com', '<a href="mailto:pablo@didavero.com">pablo@didavero.com</a>')}</p></section>`).join('')}<section><h2>${t('Referencias', 'References')}</h2><ul><li><a href="/LICENSE.txt">MIT License</a></li><li><a href="https://www.boe.es/buscar/act.php?id=BOE-A-2002-13758" rel="noreferrer">LSSI · Ley 34/2002</a></li><li><a href="https://eur-lex.europa.eu/eli/reg/2016/679/oj" rel="noreferrer">RGPD / GDPR · Regulation (EU) 2016/679</a></li><li><a href="https://www.boe.es/buscar/act.php?id=BOE-A-2018-16673" rel="noreferrer">LOPDGDD · Ley Orgánica 3/2018</a></li><li><a href="https://ai-act-service-desk.ec.europa.eu/en/ai-act" rel="noreferrer">EU AI Act · Regulation (EU) 2024/1689</a></li><li><a href="https://www.aepd.es/" rel="noreferrer">Agencia Española de Protección de Datos</a></li></ul></section></main>`;
    await fs.writeFile(path.join(directory, 'index.html'), shell(language, page.title, body, page.slug));
  }
}
await fs.writeFile(path.join(output, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${config.origin}/sitemap.xml\n`);
await fs.writeFile(path.join(output, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${pages.map(page => `<url><loc>${page.canonical}</loc><lastmod>${config.updated}</lastmod></url>`).join('')}</urlset>`);
await fs.writeFile(path.join(output, '404.html'), shell('es', 'Página no encontrada', '<main id="main" class="frame legal sheet"><h1>Página no encontrada</h1><p>La dirección no existe. <a href="/">Volver a Didavero</a>.</p></main>'));
console.log(`Built ${pages.length} bilingual pages in ${output}`);
