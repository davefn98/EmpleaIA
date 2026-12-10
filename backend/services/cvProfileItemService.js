import { createHash } from 'node:crypto';

const normalized = (value) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('es');
const studyIdentity = (study) => JSON.stringify([normalized(study.institution), normalized(study.degree), study.start_date]);
const experienceIdentity = (experience) => JSON.stringify([normalized(experience.company), normalized(experience.role), experience.start_date]);
const studyFields = ['institution', 'degree', 'start_date', 'end_date'];
const experienceFields = ['company', 'role', 'start_date', 'end_date', 'description', 'achievements'];
const hash = (value) => createHash('sha256').update(value).digest('hex');
const postgresTextArray = (values) => `{${values.map((value) => `"${value.replace(/["\\]/g, '\\$&')}"`).join(',')}}`;

// Las solicitudes repetidas para el mismo registro usan la misma clave primaria.
function recordId(userId, identity) {
  const digest = hash(userId + identity);
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

export function saveCvStudyToProfile(db, userId, item) {
  return saveCvRecord(db, userId, item, 'study', 'academic_background', studyFields, studyIdentity);
}

export function saveCvExperienceToProfile(db, userId, item) {
  return saveCvRecord(db, userId, item, 'experience', 'work_experience', experienceFields, experienceIdentity);
}

async function saveCvRecord(db, userId, item, kind, table, fields, identify) {
  const { id, confirmed, [kind]: value } = item;
  const snapshot = (record) => JSON.stringify(fields.map((field) => record[field]));
  const { data: records, error } = await db.from(table).select(['id', ...fields].join(', ')).eq('profile_id', userId);
  if (error) throw error;
  const linked = records.find((record) => record.id === id);
  const identity = identify(value);
  const matches = records.filter((record) => identify(record) === identity);
  const current = linked ?? (matches.length === 1 ? matches[0] : null);
  if (matches.some((record) => record.id !== current?.id)) return { status: 'duplicate' };
  if (current && snapshot(current) === snapshot(value)) return { status: 'unchanged', id: current.id };

  if (!current) {
    if (confirmed) return { status: 'stale' };
    const newId = recordId(userId, identity);
    const { error: insertError } = await db.from(table).insert({ id: newId, profile_id: userId, ...value });
    if (insertError?.code === '23505') return { status: 'stale' };
    if (insertError) throw insertError;
    return { status: 'saved', id: newId };
  }

  const revision = kind === 'experience' ? hash(snapshot(current)) : undefined;
  const matchesReview = revision ? confirmed?.revision === revision : confirmed?.study && snapshot(confirmed.study) === snapshot(current);
  if (confirmed?.id !== current.id || !matchesReview) {
    return { status: 'review', current, revision };
  }
  let update = db.from(table).update(value).eq('id', current.id).eq('profile_id', userId);
  for (const field of fields) {
    const previous = current[field];
    update = previous === null ? update.is(field, null)
      : update.eq(field, Array.isArray(previous) ? postgresTextArray(previous) : previous);
  }
  const { data: updated, error: updateError } = await update.select('id').maybeSingle();
  if (updateError) throw updateError;
  return updated ? { status: 'saved', id: updated.id } : { status: 'stale' };
}

export async function saveCvSkillToProfile(db, userId, { type, name }) {
  const field = type === 'technical' ? 'technical_skills' : 'soft_skills';
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: profile, error } = await db.from('profiles').select(`${field}, updated_at`).eq('id', userId).single();
    if (error) throw error;
    const skills = profile[field] || [];
    if (skills.some((skill) => normalized(skill) === normalized(name))) return { status: 'unchanged' };
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(profile.updated_at) + 1)).toISOString();
    const { data: updated, error: updateError } = await db.from('profiles')
      .update({ [field]: [...skills, name], updated_at: updatedAt })
      .eq('id', userId).eq('updated_at', profile.updated_at).select('id').maybeSingle();
    if (updateError) throw updateError;
    if (updated) return { status: 'saved' };
  }
  return { status: 'stale' };
}
