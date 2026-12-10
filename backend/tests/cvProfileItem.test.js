import assert from 'node:assert/strict';
import test from 'node:test';
import { saveCvExperienceToProfile } from '../services/cvProfileItemService.js';
import { cvProfileItemSchema } from '../validators/profileValidator.js';

const userId = 'usuario-actual';
const experience = {
  company: 'Empresa', role: 'Analista', start_date: '2025-01-01', end_date: null,
  description: 'Análisis de datos', achievements: ['Documenté las consultas'],
};

function workDatabase(records = []) {
  const data = structuredClone(records);
  const writes = [];
  return {
    data, writes,
    from(table) {
      assert.equal(table, 'work_experience');
      return {
        select: () => ({ eq: (field, value) => ({ data: data.filter((record) => record[field] === value) }) }),
        insert: (record) => { writes.push(record); data.push(record); return {}; },
        update: (patch) => {
          const filters = new Map();
          const query = {
            eq: (field, value) => { filters.set(field, value); return query; },
            is: (field, value) => { filters.set(field, value); return query; },
            select: () => query,
            maybeSingle: () => {
              assert.equal(filters.get('profile_id'), userId);
              const row = data.find((record) => record.id === filters.get('id') && record.profile_id === userId);
              if (!row) return { data: null };
              assert.equal(filters.get('description'), row.description);
              assert.equal(filters.get('achievements'), '{"Documenté las consultas"}');
              writes.push(patch);
              Object.assign(row, patch);
              return { data: { id: row.id } };
            },
          };
          return query;
        },
      };
    },
  };
}

test('guarda la experiencia con sus responsabilidades y evita duplicados en reintentos', async () => {
  const db = workDatabase();
  const item = cvProfileItemSchema.parse({ kind: 'experience', experience: { ...experience, end_date: '' } });
  const saved = await saveCvExperienceToProfile(db, userId, item);
  assert.equal(saved.status, 'saved');
  assert.deepEqual(db.data, [{ id: saved.id, profile_id: userId, ...experience }]);
  assert.deepEqual(await saveCvExperienceToProfile(db, userId, item), { status: 'unchanged', id: saved.id });
  assert.equal(db.writes.length, 1);
  assert.equal(cvProfileItemSchema.safeParse({ ...item, experience: { ...experience, end_date: '2024-12-31' } }).success, false);
});

test('una actualización requiere confirmar la revisión vigente del registro del usuario', async () => {
  const id = '58cc6dc9-6a51-4eb8-bd92-0371c1abef5c';
  const db = workDatabase([{ ...experience, id, profile_id: userId }]);
  const edited = { ...experience, description: 'Diseño de reportes' };
  const item = { kind: 'experience', id, experience: edited };
  const review = await saveCvExperienceToProfile(db, userId, item);
  assert.equal(review.status, 'review');
  db.data[0].description = 'Editada en Mi perfil';
  const outdated = await saveCvExperienceToProfile(db, userId, { ...item, confirmed: { id, revision: review.revision } });
  assert.equal(outdated.status, 'review');
  assert.equal(db.writes.length, 0);
  const confirmed = cvProfileItemSchema.parse({ ...item, confirmed: { id, revision: outdated.revision } });
  assert.deepEqual(await saveCvExperienceToProfile(db, userId, confirmed), { status: 'saved', id });
  assert.equal(db.data[0].description, 'Diseño de reportes');
});
