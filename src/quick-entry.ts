import type { Person } from './domain.js';
import { parseDate } from './presentation.js';
import type { DateContext } from './calendars.js';
export function quickName(text: string): Record<string, string> {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  if (parts.length > 3) throw new Error('Для составных имён используйте отдельные поля справа. Быстрый ввод: имя фамилия отчество.');
  const result: Record<string, string> = {};
  ['given', 'family', 'patronymic'].forEach((key, i) => { if (parts[i]) result[key] = parts[i]!; });
  return result;
}
export function quickDate(text: string, context?: DateContext) {
  const s = text.trim();
  const match = /^(~)?(?:(\d{1,2})\.)?(\d{1,2})\.(\d{4})$/.exec(s);
  if (!match) return parseDate(s, context);
  return parseDate(`${match[1] ?? ''}${match[4]}-${match[3]!.padStart(2, '0')}${match[2] ? '-' + match[2].padStart(2, '0') : ''}`, context && { ...context, inputOrder: 'ymd' });
}
export function applyQuickEntry(person: Person, name: string, dates: string, context?: DateContext): Person {
  const parts = dates.trim().replace(/^\((.*)\)$/, '$1').split(/\s*[—–;]\s*|\s+-\s+/);
  if (parts.length > 2) throw new Error('Введите рождение — смерть. Возраст вычисляется автоматически.');
  const birth = quickDate(parts[0] ?? '', context), death = quickDate(parts[1] ?? '', context);
  const result = { ...person, names: { ...person.names } };
  for (const key of ['given', 'family', 'patronymic']) delete result.names[key];
  Object.assign(result.names, quickName(name));
  if (birth) result.birth = birth; else delete result.birth;
  if (death) result.death = death; else delete result.death;
  return result;
}
