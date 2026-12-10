import { getCvExperienceDescription, hasCvEducation, hasCvExperience, toCvTextList } from './cvContent.js';
import { restoreCvDocument } from './documentDrafts.js';

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const text = (value) => typeof value === 'string' ? value.trim() : '';
const key = (value) => text(value).replace(/\s+/g, ' ').toLocaleLowerCase('es');
const records = (value) => Array.isArray(value) ? value.filter(Boolean) : [];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const uniqueSkills = (values) => [...new Map(toCvTextList(values).map((value) => [key(value), value])).values()];

export function assignCvProfileRecordIds(document) {
  if (!document) return document;
  const assign = (value) => records(value).map((record) => (
    uuid.test(record.id ?? '') || uuid.test(record.source_id ?? '')
      ? record : { ...record, id: crypto.randomUUID() }
  ));
  return {
    ...document,
    work_experience: assign(document.work_experience ?? document.experience),
    academic_background: assign(document.academic_background ?? document.education),
  };
}

export function snapshotCvProfileFields(document) {
  const restored = restoreCvDocument(document);
  const fields = ['first_name', 'last_name', 'phone', 'location', 'linkedin', 'portfolio'];
  const profile = Object.fromEntries(fields.map((field) => [field, text(restored[field])]));
  profile.contact_email = text(restored.email);
  profile.bio = text(restored.bio);
  const dates = (record) => ({ start_date: text(record.start_date), end_date: text(record.end_date) || null });
  return {
    profile,
    work_experience: records(document.work_experience ?? document.experience).filter(hasCvExperience).map((record) => ({
      id: record.source_id || record.id,
      newId: uuid.test(record.id ?? '') ? record.id : record.source_id,
      fields: {
        role: text(record.role), company: text(record.company), ...dates(record),
        description: text(getCvExperienceDescription(record)),
        achievements: toCvTextList(record.bullets ?? record.achievements),
      },
    })),
    academic_background: records(document.academic_background ?? document.education).filter(hasCvEducation).map((record) => ({
      id: record.id, newId: record.id,
      fields: { degree: text(record.degree), institution: text(record.institution), ...dates(record) },
    })),
    technical_skills: uniqueSkills(restored.technical_skills),
    soft_skills: uniqueSkills(restored.soft_skills),
  };
}

function changedFields(before, after) {
  return Object.fromEntries(Object.entries(after).filter(([field, value]) => !same(value, before[field])));
}

function recordChanges(before, after, profileRecords, identityFields) {
  const previous = new Map(before.map((record) => [record.id, record]));
  const retained = new Set(after.map((record) => record.id));
  const resolve = (record) => {
    const linked = profileRecords.find(({ id }) => id === record.id || id === record.newId);
    if (linked) return linked.id;
    const matches = profileRecords.filter((entry) => identityFields.every((field) => key(entry[field]) === key(record.fields[field])));
    if (matches.length > 1) throw new Error('Hay varios registros iguales en Mi perfil. Revisa cuál corresponde antes de guardar.');
    return matches[0]?.id;
  };
  const remove = before.filter(({ id }) => !retained.has(id)).map(resolve).filter(Boolean);
  const upsert = [];
  for (const record of after) {
    const prior = previous.get(record.id);
    if (prior && same(prior.fields, record.fields)) continue;
    const id = resolve(prior ?? record);
    upsert.push({
      id: id ?? record.newId,
      is_new: !id,
      fields: id && prior ? changedFields(prior.fields, record.fields) : record.fields,
    });
  }
  return { remove: [...new Set(remove)].filter((id) => !upsert.some((record) => record.id === id)), upsert };
}

export function prepareCvProfileChanges(before, after, currentProfile) {
  const skills = {};
  for (const field of ['technical_skills', 'soft_skills']) {
    const added = after[field].filter((value) => !before[field].some((prior) => key(prior) === key(value)));
    const removed = before[field].filter((value) => !after[field].some((current) => key(current) === key(value)));
    if (added.length || removed.length) skills[field] = { add: added, remove: removed };
  }
  return {
    profile: changedFields(before.profile, after.profile),
    skills,
    work: recordChanges(before.work_experience, after.work_experience, currentProfile.work_experience, ['role', 'company', 'start_date']),
    academic: recordChanges(before.academic_background, after.academic_background, currentProfile.academic_background, ['degree', 'institution', 'start_date']),
  };
}
