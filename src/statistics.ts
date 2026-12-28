import { visiblePeople, type Project } from './domain.js';
import { withEstimatedDates, type DateEstimates } from './experimental-dates.js';
import { ageInterval } from './ages.js';
import { normalizedName } from './naming.js';
// McCrindle from 1946 onwards. Keep earlier historical years explicit.
const cohorts = [
  [1900,'До 1901 года'], [1927,'Величайшее · 1901–1927'], [1945,'Молчаливое · 1928–1945'],
  [1964,'Беби-бумеры · 1946–1964'], [1979,'Поколение X · 1965–1979'],
  [1994,'Миллениалы · 1980–1994'], [2009,'Зумеры · 1995–2009'],
  [2024,'Альфа · 2010–2024'], [2039,'Бета · 2025–2039'], [Infinity,'После 2039 года']
] as const;
export type AgeGroup = 'alive' | 'dead' | 'all';
export function statisticsSelection(p: Project, speciesId = '', raceId = ''): Set<string> {
  const visible = visiblePeople(p);
  if (speciesId || raceId) for (const person of p.people) {
    if ((speciesId && person.speciesId!==speciesId) || (raceId && person.raceId!==raceId)) visible.delete(person.id);
  }
  return visible;
}
export function statistics(p: Project, group: AgeGroup = 'dead', estimates = false, now = new Date(), experiment?: DateEstimates, visible: ReadonlySet<string> = visiblePeople(p)) {
  const people = p.people.filter(x => visible.has(x.id));
  const biographies: { person: Project['people'][number]; length: number }[] = [];
  const sexes = { male: 0, female: 0, other: 0, unknown: 0 }, life = { alive: 0, dead: 0, unknown: 0 };
  const names = new Map<string, { name: string; count: number; ids: string[] }>();
  const generations = cohorts.map(([,name])=>({name,ids:[] as string[]}));
  let missingGeneration=0;
  let unnamed = 0, estimated = 0, experimental = 0, eligible = 0, blankDates = 0;
  const ages: number[] = [], ageRows = new Map<number, string[]>(), unnamedIds: string[] = [];
  for (const person of people) {
    const length = [person.biography, ...(person.biographyTabs ?? []).map(tab=>tab.text)]
      .reduce((sum,text)=>sum+Array.from(text.trim()).length,0);
    if (length) biographies.push({ person, length });
    const birth = person.birth;
    if (birth?.year===undefined || birth.approximate || birth.range || birth.alternatives) missingGeneration++;
    else generations[cohorts.findIndex(([end]) => birth.year! <= end)]!.ids.push(person.id);
    sexes[person.sex]++; life[person.lifeStatus]++;
    const key = normalizedName(person.names.given ?? '');
    if (!key) { unnamed++; unnamedIds.push(person.id); } else { const entry = names.get(key) ?? { name: person.names.given!.trim(), count: 0, ids: [] }; entry.count++; entry.ids.push(person.id); names.set(key, entry); }
    if (!person.birth) blankDates++;
    if (group !== 'all' && person.lifeStatus !== group) continue;
    eligible++;
    const guess = experiment?.get(person.id), guessed = !!(guess?.birth || (guess?.death && person.lifeStatus === 'dead'));
    const interval = ageInterval(withEstimatedDates(person,guess), now, p.calendar); if (!interval) continue;
    const uncertain = interval.approximate || interval.min !== interval.max;
    if (uncertain && !estimates && !guessed) continue;
    if (uncertain) estimated++;
    if (guessed) experimental++;
    const value = (interval.min + interval.max) / 2; ages.push(value);
    const ids = ageRows.get(value) ?? []; ids.push(person.id); ageRows.set(value, ids);
  }
  ages.sort((a, b) => a - b);
  biographies.sort((a, b) => b.length - a.length);
  const n = ages.length, mean = n ? ages.reduce((a, b) => a + b, 0) / n : undefined;
  const median = n ? (ages[Math.floor((n - 1) / 2)]! + ages[Math.floor(n / 2)]!) / 2 : undefined;
  const variance = mean === undefined ? undefined : ages.reduce((sum, age) => sum + (age - mean) ** 2, 0) / n;
  const histogram = Array.from({ length: 11 }, (_, i) => ({ label: i === 10 ? '100+' : `${i * 10}–${i * 10 + 9}`, count: 0 }));
  for (const age of ages) histogram[Math.min(10, Math.floor(age / 10))]!.count++;
  return { missingGeneration, generations: generations.filter(row=>row.ids.length).map(row=>({...row,count:row.ids.length})), total: people.length, sexes, life, names: [...names.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru')),
    biographies, ageRows: [...ageRows].sort((a, b) => a[0] - b[0]).map(([age, ids]) => ({ name: String(age), count: ids.length, ids })), unnamedIds, standardDeviation: variance === undefined ? undefined : Math.sqrt(variance), unnamed, blankDates, eligible, n, excluded: eligible - n, estimated, experimental, mean, median, variance, histogram };
}

/** Count unordered pairs with a direct shared parent. A common pair of parents is indexed twice. */
export function siblingStatistics(project: Project, visible: ReadonlySet<string> = visiblePeople(project)) {
  const parentsByChild = new Map<string, string[]>();
  for (const { childId, parentId } of project.relationships) {
    if (!visible.has(childId)) continue;
    const parents = parentsByChild.get(childId) ?? [];
    parents.push(parentId); parentsByChild.set(childId, parents);
  }
  const families = new Map<string, { incomplete: number; complete: number; others: Map<string, number> }>();
  for (const parents of parentsByChild.values()) {
    for (const [index, parentId] of parents.entries()) {
      const family = families.get(parentId) ?? { incomplete:0, complete:0, others:new Map<string,number>() };
      families.set(parentId, family);
      const other = parents[1-index];
      if (other === undefined) { family.incomplete++; continue; }
      family.complete++;
      family.others.set(other, (family.others.get(other) ?? 0)+1);
    }
  }
  const pairs = (n: number) => n*(n-1)/2;
  let sharedTwice=0, different=0, incomplete=0;
  for (const family of families.values()) {
    const shared = [...family.others.values()].reduce((sum,count)=>sum+pairs(count),0);
    sharedTwice += shared;
    different += pairs(family.complete) - shared;
    incomplete += pairs(family.incomplete) + family.incomplete * family.complete;
  }
  return { same:sharedTwice/2, different, incomplete };
}

/** Each visible parent-child relationship contributes one observation, including later births. */
export function parentAgeDensity(p: Project, estimates = false, experiment?: DateEstimates, visible: ReadonlySet<string> = visiblePeople(p)) {
  const people = new Map(p.people.map(x => [x.id, x]));
  const samples: { age: number; parentId: string; childId: string; estimated: boolean; experimental?: boolean }[] = [];
  let total = 0;
  for (const r of p.relationships) {
    if (!visible.has(r.parentId) || !visible.has(r.childId)) continue;
    total++;
    const a = people.get(r.parentId)!, b = people.get(r.childId)!;
    const parentBirth=experiment?.get(a.id)?.birth, childBirth=experiment?.get(b.id)?.birth;
    const experimental=!!(parentBirth||childBirth);
    const interval = ageInterval({ ...a, birth:parentBirth??a.birth, lifeStatus: 'dead', death: childBirth??b.birth }, new Date(), p.calendar);
    if (!interval || (interval.min === 0 && interval.max === 0)) continue;
    const uncertain = interval.approximate || interval.min !== interval.max;
    if (uncertain && !estimates && !experimental) continue;
    samples.push({ age: (interval.min + interval.max) / 2, parentId: a.id, childId: b.id, estimated: uncertain, ...(experimental?{experimental}: {}) });
  }
  const n = samples.length, mean = n ? samples.reduce((s, x) => s + x.age, 0) / n : 0;
  const sd = n ? Math.sqrt(samples.reduce((s, x) => s + (x.age - mean) ** 2, 0) / n) : 0;
  const bandwidth = Math.max(1, 1.06 * sd * Math.max(1, n) ** -0.2);
  const frequency = new Map<number, number>();
  let max = 60;
  for (const { age } of samples) { max = Math.max(max, age + 4 * bandwidth); frequency.set(age, (frequency.get(age) ?? 0) + 1); }
  const ages = [...frequency];
  const points = Array.from({ length: 201 }, (_, i) => { const x = i * max / 200; return { x, y: n ? ages.reduce((s, [age, count]) => s + count * Math.exp(-0.5 * ((x - age) / bandwidth) ** 2), 0) / (n * bandwidth * Math.sqrt(2 * Math.PI)) : 0 }; });
  return { samples, points, bandwidth, total, excluded: total - n, estimated: samples.filter(x => x.estimated).length };
}

export function familyCompleteness(project: Project) {
  const parents = new Map<string, string[]>(), spouses = new Map<string, Set<string>>();
  for (const { partnerIds: [a, b] } of project.marriages) {
    for (const [person, partner] of [[a, b], [b, a]] as const) {
      const set = spouses.get(person) ?? new Set<string>();
      set.add(partner); spouses.set(person, set);
    }
  }
  for (const { childId, parentId } of project.relationships) {
    const group = parents.get(childId) ?? [];
    group.push(parentId); parents.set(childId, group);
  }
  const missingParent = new Set<string>(), missingMarriage = new Set<string>();
  for (const [child, family] of parents) {
    if (family.length === 1 && spouses.has(family[0]!)) missingParent.add(child);
    for (const [i, a] of family.entries()) for (const b of family.slice(i + 1)) {
      if (!spouses.get(a)?.has(b)) { missingMarriage.add(a); missingMarriage.add(b); }
    }
  }
  return { missingParent, missingMarriage };
}

// Half-open ranges include fractional ages from estimated dates. Keep empty bins.
export function parentAgeBins(samples:ReadonlyArray<{age:number}>) {
  if(!samples.length)return [];
  let min=Infinity, max=-Infinity;
  for(const {age} of samples){min=Math.min(min,age);max=Math.max(max,age);}
  let step=1;
  for(let power=1;Math.floor(max/step)-Math.floor(min/step)>=30;power*=10) {
    step=[power*2,power*5,power*10].find(n=>Math.floor(max/n)-Math.floor(min/n)<30) ?? power*10;
  }
  const first=Math.floor(min/step)*step;
  const bins=Array.from({length:Math.floor((max-first)/step)+1},(_,i)=>({from:first+i*step,until:first+(i+1)*step,count:0}));
  for(const {age} of samples) bins[Math.floor((age-first)/step)]!.count++;
  return bins;
}
