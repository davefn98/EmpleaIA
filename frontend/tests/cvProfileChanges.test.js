import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareCvProfileChanges, snapshotCvProfileFields } from '../src/utils/cvProfileChanges.js';

test('guardar en Mi perfil aplica las altas, las bajas y solo los campos que se editaron en el CV', () => {
  const removedId = '00000000-0000-4000-8000-000000000001';
  const editedId = '00000000-0000-4000-8000-000000000002';
  const newId = '00000000-0000-4000-8000-000000000003';
  const unrelatedId = '00000000-0000-4000-8000-000000000004';
  const before = {
    personal_info: { first_name: 'Ada', email: 'ada@example.test' },
    work_experience: [
      { source_id: removedId, role: 'Retirar', company: 'Empresa' },
      { source_id: editedId, role: 'Original', company: 'Empresa', bullets: ['Redacción adaptada'] },
    ],
    technical_skills: ['SQL', 'Docker'],
  };
  const after = {
    ...before,
    personal_info: { ...before.personal_info, phone: '12345' },
    work_experience: [
      { ...before.work_experience[1], role: 'Editado', hidden_from_cv: true },
      { id: newId, role: 'Nuevo cargo', company: 'Otra empresa', start_date: '2025-01-01' },
    ],
    technical_skills: ['docker', 'Node.js'],
  };
  const changes = prepareCvProfileChanges(snapshotCvProfileFields(before), snapshotCvProfileFields(after), {
    work_experience: [{ id: removedId }, { id: editedId }, { id: unrelatedId }],
    academic_background: [],
  });
  assert.deepEqual(changes.profile, { phone: '12345' });
  assert.deepEqual(changes.skills, { technical_skills: { add: ['Node.js'], remove: ['SQL'] } });
  assert.deepEqual(changes.work.remove, [removedId]);
  assert.deepEqual(changes.work.upsert[0], { id: editedId, is_new: false, fields: { role: 'Editado' } });
  assert.equal(changes.work.upsert[1].id, newId);
  assert.equal(changes.work.upsert[1].is_new, true);
});
