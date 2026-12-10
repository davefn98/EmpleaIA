export function groupWorkExperienceByCompany(experiences) {
  const companies = new Map();
  const groups = [];

  for (const experience of experiences) {
    const company = typeof experience.company === 'string'
      ? experience.company.trim().replace(/\s+/g, ' ')
      : '';
    const companyKey = company.toLocaleLowerCase('es')
      .normalize('NFD')
      .replace(/([aeiou])\u0301/g, '$1');
    const existingGroup = companies.get(companyKey);
    if (existingGroup) {
      existingGroup.roles.push(experience);
    } else {
      const group = { company, roles: [experience] };
      groups.push(group);
      if (companyKey) companies.set(companyKey, group);
    }
  }

  return groups;
}
