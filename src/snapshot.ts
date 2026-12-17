import type { Media, Project } from './domain.js';

// Clone mutable metadata while sharing immutable image strings. structuredClone of
// the complete project copies tens of MB of base64 for every undo operation.
export function cloneProject(project: Project): Project {
  const copy = structuredClone({ ...project, media: project.media.map(({ dataUrl: _, ...m }) => m) });
  return { ...copy, media: copy.media.map((m, i) => ({ ...m, dataUrl: project.media[i]!.dataUrl })) };
}
export interface Snapshot {
  project: Omit<Project, 'media'> & { media: (Omit<Media, 'dataUrl'> & { dataUrl?: string })[] };
}
export function snapshot(project: Project, known: ReadonlyMap<string, string>): Snapshot {
  return { project: { ...project, media: project.media.map(m => {
    if (known.get(m.id) !== m.dataUrl) return m;
    const { dataUrl: _, ...metadata } = m; return metadata;
  }) } };
}
export function restoreSnapshot(data: Snapshot, previous?: Project): Project {
  const known = new Map(previous?.media.map(m => [m.id, m.dataUrl]));
  return { ...data.project, media: data.project.media.map(m => {
    const dataUrl = m.dataUrl ?? known.get(m.id);
    if (dataUrl === undefined) throw new Error('Не получены данные изображения для восстановления.');
    return { ...m, dataUrl };
  }) };
}
