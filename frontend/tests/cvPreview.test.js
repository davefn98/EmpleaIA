import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';

const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const templates = ['classic', 'modern-sidebar', 'minimal', 'executive', 'tech', 'creative-simple'];
let vite;
let CVPreview;
let normalizeCvData;
let CvContentEditor;

before(async () => {
  vite = await createServer({
    root: frontendRoot,
    configFile: false,
    appType: 'custom',
    logLevel: 'silent',
    plugins: [react()],
    server: { middlewareMode: true }
  });
  ({ default: CVPreview, normalizeCvData } = await vite.ssrLoadModule('/src/components/cv/CVPreview.jsx'));
  ({ default: CvContentEditor } = await vite.ssrLoadModule('/src/components/cv/CvContentEditor.jsx'));
});

after(async () => {
  await vite?.close();
});

test('normalizeCvData adapta el contrato nuevo y respeta el orden priorizado de categorías', () => {
  const result = normalizeCvData({}, {
    headline: 'Frontend Engineer',
    professional_summary: 'Resumen dirigido a la vacante.',
    work_experience: [{ company: 'Acme', role: 'Developer', start_date: '2023-01-01', end_date: '', bullets: ['Redujo latencia', 'Lideró entregas'] }],
    technical_skills: {
      backend: ['Node.js'],
      cloud: ['AWS'],
      frontend: ['React', 'TypeScript']
    },
    technical_skill_order: ['frontend', 'cloud', 'backend'],
    soft_skills: ['Comunicación', 'Liderazgo']
  });

  assert.equal(result.headline, 'Frontend Engineer');
  assert.equal(result.professionalSummary, 'Resumen dirigido a la vacante.');
  assert.deepEqual(result.workExperience[0].bullets, ['Redujo latencia', 'Lideró entregas']);
  assert.equal(result.workExperience[0].period, '2023-01-01 - Actual');
  assert.deepEqual(result.skillCategories.map((category) => category.label), ['Frontend', 'Cloud', 'Backend']);
  assert.deepEqual(result.softSkills, ['Comunicación', 'Liderazgo']);
});

test('normalizeCvData mantiene compatibilidad con CV persistidos anteriores', () => {
  const result = normalizeCvData({}, {
    profile_summary: 'Resumen antiguo',
    experience: [{ role: 'Analista', impact_description: 'Automatizó reportes', achievements: ['Ahorró 10 horas'] }],
    skills_categories: {
      languages_and_frameworks: ['JavaScript'],
      tools_and_databases: ['PostgreSQL'],
      methodologies_and_soft_skills: ['Scrum']
    }
  });

  assert.equal(result.professionalSummary, 'Resumen antiguo');
  assert.equal(result.workExperience[0].description, 'Automatizó reportes');
  assert.deepEqual(result.workExperience[0].bullets, ['Ahorró 10 horas']);
  assert.deepEqual(result.technicalSkills, ['JavaScript', 'PostgreSQL']);
  assert.deepEqual(result.softSkills, ['Scrum']);
});

test('normalizeCvData respeta una selección técnica explícitamente vacía', () => {
  const result = normalizeCvData({ technical_skills: ['React'] }, {
    technical_skills: {
      backend: [], cloud: [], architecture: [], databases: [], integration: [],
      testing: [], devops: [], security: [], frontend: [], other: []
    }
  });
  assert.deepEqual(result.technicalSkills, []);
});

test('una versión editada muestra el puesto y la habilidad agregados y oculta los registros excluidos', () => {
  const cvData = {
    personal_info: { first_name: 'Ada' },
    professional_summary: '',
    profile_summary: 'Resumen reemplazado',
    work_experience: [
      { role: 'Puesto original', hidden_from_cv: true },
      { role: 'Puesto agregado', bullets: ['Responsabilidad agregada'] }
    ],
    academic_background: [{ degree: 'Estudio oculto', hidden_from_cv: true }],
    technical_skills: [{ key: 'backend', label: 'Backend', skills: ['Node.js', 'API REST'] }]
  };
  const html = renderToStaticMarkup(React.createElement(CVPreview, { cvData, theme: { template: 'executive' } }));
  assert.match(html, /Puesto agregado/);
  assert.match(html, /Responsabilidad agregada/);
  assert.match(html, /API REST/);
  assert.doesNotMatch(html, /Puesto original|Resumen reemplazado|Estudio oculto/);
  assert.equal(cvData.work_experience.length, 2);
});

test('la vista previa omite los estudios y puestos nuevos hasta que tengan contenido', () => {
  const pending = { id: 'nuevo', hidden_from_cv: false, start_date: '2025-02-03' };
  const existing = { degree: 'Ingeniería', institution: 'Instituto', start_date: '2024-05' };
  const cvData = {
    academic_background: [existing, { ...pending, degree: '   ' }],
    work_experience: [pending],
  };
  const preview = normalizeCvData({}, cvData);
  assert.deepEqual(preview.education.map(({ degree }) => degree), ['Ingeniería']);
  assert.equal(preview.education[0].period, '2024-05 - Actual');
  assert.deepEqual(preview.workExperience, []);
  const updatedPreview = normalizeCvData({}, {
    ...cvData,
    academic_background: [existing, { ...pending, institution: 'Nueva institución' }],
    work_experience: [{ ...pending, company: 'Nueva empresa' }],
  });
  assert.equal(updatedPreview.education.length, 2);
  assert.equal(updatedPreview.workExperience.length, 1);
});

test('el editor distingue un resumen vacío de uno oculto', () => {
  const renderEditor = (summary) => renderToStaticMarkup(React.createElement(CvContentEditor, {
    document: { personal_info: {}, professional_summary: summary },
    visibleSections: { professionalSummary: false },
  }));
  const empty = renderEditor('   ');
  assert.match(empty, /Escribe un resumen para verlo en el CV/);
  assert.doesNotMatch(empty, /Mostrar el resumen|type="checkbox"/);
  const hidden = renderEditor('Resumen de prueba');
  assert.match(hidden, /Oculto en el CV/);
  assert.match(hidden, /Mostrar el resumen/);
  assert.equal(normalizeCvData({}, { professional_summary: '   ' }).professionalSummary, '');
});

test('la vista de un borrador usa el contacto guardado y respeta sus secciones', () => {
  const html = renderToStaticMarkup(React.createElement(CVPreview, {
    profile: { first_name: 'Perfil actual', email: 'actual@example.com', phone: '999' },
    cvData: {
      personal_info: { first_name: 'Ada', last_name: 'Lovelace', email: 'guardado@example.com', phone: '123' },
      professional_summary: 'Resumen guardado', work_experience: [{ company: 'Empresa guardada', role: 'Engineer' }],
      technical_skills: { backend: ['Node.js'] }, academic_background: []
    },
    theme: { template: 'classic', visibleSections: { email: false, experience: false }, sectionOrder: ['skills', 'summary'] }
  }));
  assert.match(html, /Ada/);
  assert.match(html, /123/);
  assert.match(html, /Resumen guardado/);
  assert.doesNotMatch(html, /Perfil actual|actual@example.com|guardado@example.com|Empresa guardada/);
  assert.ok(html.indexOf('Node.js') < html.indexOf('Resumen guardado'));
});

test('colecciones históricas malformadas no dejan la pantalla del CV en blanco', () => {
  const normalized = normalizeCvData(null, { work_experience: 'texto antiguo', academic_background: {}, projects: 'texto' });
  assert.deepEqual(normalized.workExperience, []);
  assert.deepEqual(normalized.education, []);
  assert.deepEqual(normalized.projects, []);
  assert.doesNotThrow(() => renderToStaticMarkup(React.createElement(CVPreview, { cvData: { work_experience: 'texto antiguo', academic_background: {} } })));
});

test('las seis plantillas muestran la empresa encima de sus cargos visibles, incluso cuando solo tiene uno', () => {
  const cvData = {
    work_experience: [
      { company: 'Pacífico Seguros', role: 'Arquitecto de Soluciones', start_date: '2025-01-01', description: 'Diseñó servicios' },
      { role: 'Consultor' },
      { company: 'Empresa Distinta', role: 'Instructor' },
      { company: '  PACIFICO   SEGUROS ', role: 'Practicante de Datos', period: '2024-01 a 2024-06', bullets: ['Creó consultas'] },
      { role: 'Independiente' },
      { company: 'Pacífico Seguros', role: 'Puesto oculto', hidden_from_cv: true }
    ]
  };
  const expectedOrder = /Pacífico Seguros[\s\S]+Arquitecto de Soluciones[\s\S]+2025-01-01 - Actual[\s\S]+Diseñó servicios[\s\S]+Practicante de Datos[\s\S]+2024-01 a 2024-06[\s\S]+Creó consultas[\s\S]+Consultor[\s\S]+Empresa Distinta[\s\S]+Instructor[\s\S]+Independiente/;

  for (const template of templates) {
    const html = renderToStaticMarkup(React.createElement(CVPreview, { cvData, theme: { template } }));

    assert.equal(html.match(/pac[íi]fico\s+seguros/gi)?.length, 1, template);
    assert.match(html, expectedOrder, template);
    assert.doesNotMatch(html, /Puesto oculto/, template);
  }
});

test('las seis plantillas renderizan el contrato y los marcadores de paginación del PDF', () => {
  const renderedTemplates = [];
  const longBullet = 'Implementó una mejora medible y documentada. '.repeat(20);
  const props = {
    profile: { first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com' },
    cvData: {
      headline: 'Principal Platform Engineer',
      professional_summary: 'Diseña plataformas confiables.',
      work_experience: [
        { company: 'Acme', role: 'Engineer', period: '2024 - Actual', bullets: ['Mejoró la entrega continua'] },
        { company: 'Globex', role: 'Lead Engineer', period: '2020 - 2024', bullets: [longBullet, longBullet, longBullet, longBullet] }
      ],
      technical_skills: {
        devops: ['Kubernetes', 'Terraform']
      },
      technical_skill_order: ['devops'],
      soft_skills: ['Mentoría'],
      certifications: ['AWS Cloud Practitioner']
    },
    sectionOrder: ['summary', 'experience', 'skills']
  };

  for (const template of templates) {
    const html = renderToStaticMarkup(React.createElement(CVPreview, {
      ...props,
      theme: { template }
    }));
    renderedTemplates.push(html);

    assert.match(html, /Principal Platform Engineer/, `${template} debe renderizar headline`);
    assert.match(html, /Mejoró la entrega continua/, `${template} debe renderizar bullets`);
    assert.match(html, /DevOps/, `${template} debe renderizar la categoría priorizada`);
    assert.match(html, /Mentoría/, `${template} debe renderizar soft skills`);
    assert.match(html, /AWS Cloud Practitioner/, `${template} debe renderizar certificaciones`);
    assert.match(html, /class="pdf-section-heading"/, `${template} debe marcar encabezados`);
    assert.match(html, /data-pdf-experience-size="small"/, `${template} debe proteger experiencias pequeñas`);
    assert.match(html, /data-pdf-experience-size="large"/, `${template} debe permitir experiencias grandes`);
    assert.doesNotMatch(html, /position:absolute/, `${template} no debe usar pies absolutos`);
  }

  const renderedMarkup = renderedTemplates.join('');
  assert.match(renderedMarkup, /class="pdf-experience-heading"/);
  assert.match(renderedMarkup, /class="pdf-keep-together"/);
  assert.match(renderedMarkup, /data-pdf-keep-together="true"/);
});
