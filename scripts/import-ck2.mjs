import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { open, readFile, readdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { finished } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { compareBirth, newProject } from '../dist/domain.js';
import { pointValid } from '../dist/dates.js';
import { hexColor } from '../dist/house-colors.js';
import { autoLayout } from '../dist/layout.js';
import { saveProject } from '../dist/storage.js';

const characterFields = new Set(['bn', 'name', 'dnt', 'b_d', 'd_d', 'fem', 'fat', 'rfat', 'mot', 'spouse']);
const assignment = /^([^\s={}]+)\s*=\s*(.*)$/;
const isId = value => /^[1-9]\d*$/.test(value ?? '');
const unquote = value => value.startsWith('"') && value.endsWith('"')
  ? value.slice(1, -1).replace(/\\(["\\])/g, '$1')
  : value;
const personId = id => `ck2-person-${id}`;
const houseId = id => `ck2-dynasty-${id}`;

function runTar(args) {
  const subprocess = spawn('tar', args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let errorText = '';
  subprocess.stderr.setEncoding('utf8').on('data', chunk => { errorText += chunk; });
  const done = new Promise((resolve, reject) => {
    subprocess.once('error', reject);
    subprocess.once('close', code => code === 0 ? resolve() : reject(new Error(errorText.trim() || `tar: ${code}`)));
  });
  // Stdout is consumed separately. Mark an early process failure as handled until the read finishes.
  done.catch(() => {});
  return { stdout: subprocess.stdout, done, close: () => subprocess.kill() };
}

async function openSave(path) {
  const file = await open(path, 'r');
  const signature = Buffer.alloc(4);
  try { await file.read(signature); } finally { await file.close(); }
  if (!signature.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    const stream = createReadStream(path);
    const done = finished(stream);
    done.catch(() => {});
    return { stream, done, close: () => stream.destroy() };
  }

  const list = runTar(['-tf', path]);
  list.stdout.setEncoding('utf8');
  let names = '';
  for await (const chunk of list.stdout) names += chunk;
  await list.done;
  const candidates = names.trimEnd().split(/\r?\n/).filter(name => /(?:^|[/\\])gamestate$|\.ck2$/i.test(name));
  if (candidates.length !== 1) throw new Error('В ZIP должен быть один файл состояния CK2.');
  const archive = runTar(['-xOf', path, '--', candidates[0]]);
  return { stream: archive.stdout, done: archive.done, close: archive.close };
}

export async function readSave(path, encoding) {
  const decoder = new TextDecoder(encoding, { fatal: true });
  const decode = value => decoder.decode(Buffer.from(unquote(value), 'latin1'));
  const source = await openSave(resolve(path));
  const people = new Map(), dynasties = new Map();
  let section, player, date, record, charactersClosed = false;
  let lineNumber = 0;
  try {
    const lines = createInterface({ input: source.stream.setEncoding('latin1'), crlfDelay: Infinity });
    for await (const line of lines) {
      lineNumber++;
      if (lineNumber === 1) {
        if (line.replace(/^\xef\xbb\xbf/, '').trim() !== 'CK2txt') {
          throw new Error('Ожидалось текстовое сохранение CK2 (CK2txt), обычное или в ZIP.');
        }
        continue;
      }
      if (charactersClosed && section !== 'dynasties' && !/^\tdynasties\s*=/.test(line)) continue;
      const depth = /^\t*/.exec(line)[0].length;
      if (depth < 1 || depth > 3) continue;
      const content = line.trim();
      const entry = assignment.exec(content);
      if (depth === 1) {
        if (section === 'character' && content === '}') charactersClosed = true;
        if (entry || content === '}') {
          section = entry?.[1];
          record = undefined;
        }
        if (entry?.[1] === 'date') date = unquote(entry[2]);
      } else if (section === 'player' && depth === 2 && entry?.[1] === 'id') {
        player = unquote(entry[2]);
      } else if (section === 'character' || section === 'dynasties') {
        if (depth === 2) {
          if (entry && isId(entry[1])) {
            const [, id, value] = entry;
            if (value && value !== '{' && value !== '{}') {
              throw new Error(`Не удалось прочитать запись CK2, строка ${lineNumber}.`);
            }
            record = { id };
            if (section === 'character') {
              if (people.has(id)) throw new Error(`В сохранении повторяется ID персонажа ${id}.`);
              people.set(id, record);
            }
          } else if (content === '}') {
            record = undefined;
          }
        } else if (record && entry) {
          const [, key, value] = entry;
          if (section === 'dynasties' && key === 'name') dynasties.set(record.id, decode(value));
          if (section !== 'character' || !characterFields.has(key)) continue;
          if (key === 'spouse') (record.spouses ??= []).push(unquote(value));
          else record[key] = key === 'bn' || key === 'name' ? decode(value) : unquote(value);
        }
      }
    }
    await source.done;
  } finally {
    source.close();
  }
  if (!charactersClosed || !people.size || !date) throw new Error('В сохранении нет полного раздела персонажей или даты партии.');
  return { people, dynasties, player, date };
}

// Definition files use arbitrary indentation. Read only top-level IDs and their immediate name fields.
export async function readDynasties(folders, encoding) {
  const names = new Map();
  const decoder = new TextDecoder(encoding, { fatal: true });
  for (const folder of folders) {
    const entries = (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'));
    for (const file of entries) {
      if (!file.isFile() || !file.name.toLowerCase().endsWith('.txt')) continue;
      const bytes = await readFile(join(folder, file.name));
      const text = bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))
        ? new TextDecoder('utf8', { fatal: true }).decode(bytes) : decoder.decode(bytes);
      const tokens = text.match(/"(?:\\.|[^"\\])*"|#[^\r\n]*|[^\s{}="#]+|[{}=]/g)?.filter(token => !token.startsWith('#')) ?? [];
      let depth = 0, id;
      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (token === '{') {
          if (depth === 0) id = tokens[i - 1] === '=' && isId(tokens[i - 2]) ? tokens[i - 2] : undefined;
          depth++;
        } else if (token === '}') {
          depth--;
        } else if (depth === 1 && id && token === 'name' && tokens[i + 1] === '=' && tokens[i + 2] !== undefined) {
          names.set(id, unquote(tokens[i + 2]));
          i += 2;
        }
      }
    }
  }
  return names;
}

function parentIds(person) {
  // CK2 can store the recorded father and a different biological father.
  const father = isId(person.rfat) ? person.rfat : person.fat;
  return [...new Set([father, person.mot].filter(isId))];
}

export function selectBloodDynasties(people, seed) {
  const members = new Map(), children = new Map();
  function index(map, key, id) {
    const ids = map.get(key) ?? [];
    ids.push(id);
    map.set(key, ids);
  }
  for (const person of people.values()) {
    if (isId(person.dnt)) index(members, person.dnt, person.id);
    for (const parent of parentIds(person)) if (people.has(parent)) index(children, parent, person.id);
  }
  if (!members.has(seed)) throw new Error(`В сохранении нет персонажей династии ${seed}.`);

  const included = new Set(), houses = new Set(), ancestors = new Set();
  const up = [], down = [];
  function activate(house) {
    if (!isId(house) || houses.has(house)) return;
    houses.add(house);
    for (const id of members.get(house)) up.push(id);
  }
  activate(seed);
  let upIndex = 0, downIndex = 0;
  while (upIndex < up.length || downIndex < down.length) {
    // Ancestors also start a downward search. A downward-only relative
    // does not lead back up to an unrelated co-parent.
    while (upIndex < up.length) {
      const id = up[upIndex++];
      if (ancestors.has(id)) continue;
      ancestors.add(id);
      down.push(id);
      for (const parent of parentIds(people.get(id))) if (people.has(parent)) up.push(parent);
    }
    if (downIndex === down.length) continue;
    const id = down[downIndex++];
    if (included.has(id)) continue;
    included.add(id);
    activate(people.get(id).dnt);
    for (const child of children.get(id) ?? []) down.push(child);
  }
  return { included, houses };
}

function dateFromSave(value) {
  const parts = /^(-?\d+)(?:\.(\d+)(?:\.(\d+))?)?$/.exec(value);
  if (!parts) return;
  const [, year, month, day] = parts;
  const date = { year: Number(year) };
  if (!pointValid(date)) return;
  // A day incompatible with the project calendar leaves its known month and year.
  if (month !== undefined && pointValid({ ...date, month: Number(month) })) date.month = Number(month);
  if (date.month !== undefined && day !== undefined && pointValid({ ...date, day: Number(day) })) date.day = Number(day);
  return date;
}

export function buildProject(save, definitions, seed, title) {
  const { included, houses } = selectBloodDynasties(save.people, seed);
  const project = newProject();
  const saveDate = dateFromSave(save.date);
  if (!saveDate) throw new Error('Не удалось прочитать дату партии.');
  project.calendar.mode = 'fantasy';
  project.calendar.currentYear = saveDate.year;
  project.title = title;
  const houseNames = new Map();
  let unnamedHouses = 0;
  for (const id of [...houses].sort((a, b) => Number(a) - Number(b))) {
    const name = save.dynasties.get(id)?.trim() || definitions.get(id)?.trim();
    if (name) houseNames.set(id, name);
    else unnamedHouses++;
    project.houses.push({ id: houseId(id), name: name || `Династия CK2 №${id}`, color: hexColor((Number(id) * 137.508) % 360, .68, .60) });
  }

  const ordered = [...included].sort((a, b) => Number(a) - Number(b));
  const marriages = new Set();
  let partialDates = 0, missingParents = 0;
  function importDate(value) {
    if (value === undefined) return;
    const date = dateFromSave(value);
    const retained = [date?.year, date?.month, date?.day].filter(part => part !== undefined);
    if (!date || retained.length !== value.split('.').length) partialDates++;
    return date;
  }
  for (const id of ordered) {
    const source = save.people.get(id), given = source.bn || source.name, family = houseNames.get(source.dnt);
    const names = {};
    if (given) names.given = given;
    if (family) names.family = family;
    const person = {
      id: personId(id), names, biography: '', suffixMode: 'auto',
      sex: source.fem === 'yes' ? 'female' : source.fem === 'no' || source.fem === undefined ? 'male' : 'unknown',
      lifeStatus: source.d_d !== undefined ? 'dead' : source.b_d ? 'alive' : 'unknown',
      birth: importDate(source.b_d), death: importDate(source.d_d)
    };
    if (isId(source.dnt)) person.houseId = houseId(source.dnt);
    project.people.push(person);

    const parents = parentIds(source);
    missingParents += parents.filter(parent => !save.people.has(parent)).length;
    const present = parents.filter(parent => included.has(parent));
    const primary = present.find(parent => source.dnt && save.people.get(parent).dnt === source.dnt) ?? present[0];
    for (const parent of present) project.relationships.push({
      id: `ck2-parent-${parent}-${id}`, kind: 'parent-child',
      parentId: personId(parent), childId: person.id, order: project.relationships.length,
      ...(parent === primary ? {} : { role: 'secondary' })
    });
    for (const spouse of source.spouses ?? []) {
      if (!included.has(spouse) || spouse === id) continue;
      const pair = [id, spouse].sort((a, b) => Number(a) - Number(b)), key = pair.join('-');
      if (marriages.has(key)) continue;
      marriages.add(key);
      project.marriages.push({ id: `ck2-marriage-${key}`, partnerIds: pair.map(personId) });
    }
  }

  const seedHouse = houseId(seed);
  const focus = project.people.find(person => person.id === personId(save.player) && person.houseId === seedHouse)
    ?? project.people.filter(person => person.houseId === seedHouse).sort(compareBirth)[0];
  project.people.splice(project.people.indexOf(focus), 1);
  project.people.unshift(focus);
  project.view.houseId = seedHouse;
  autoLayout(project);
  const pos = project.view.nodes[focus.id];
  if (pos) project.view.camera = { x: 400 - pos.x * .7, y: 230 - pos.y * .7, zoom: .7 };
  return { project, partialDates, missingParents, unnamedHouses };
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      seed: { type: 'string' },
      dynasties: { type: 'string', multiple: true, default: [] },
      encoding: { type: 'string', default: 'windows-1252' }
    }
  });
  if (positionals.length !== 2 || !isId(values.seed)) {
    throw new Error('Использование: node scripts/import-ck2.mjs <сейв.ck2> <новый.ygg> --seed <ID династии> [--encoding windows-1251] [--dynasties <папка common/dynasties>]');
  }
  const [input, output] = positionals;
  const [save, names] = await Promise.all([readSave(input, values.encoding), readDynasties(values.dynasties, values.encoding)]);
  const result = buildProject(save, names, values.seed, basename(output, '.ygg'));
  const { project, ...diagnostics } = result;
  await saveProject(output, project, undefined);
  console.log(JSON.stringify({
    charactersInSave: save.people.size, people: project.people.length, houses: project.houses.length,
    parentLinks: project.relationships.length, marriages: project.marriages.length, ...diagnostics
  }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
