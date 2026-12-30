import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { browserDraft, ConflictError, mergeProject, proposalPortraits, validateShared } from './model.mjs';

const day=86_400_000;
export const hash = value => createHash('sha256').update(value).digest('hex');
const publicSchema=`
  CREATE TABLE members (id TEXT PRIMARY KEY, person TEXT UNIQUE, name TEXT NOT NULL);
  CREATE TABLE sessions (digest TEXT PRIMARY KEY, name TEXT NOT NULL, agent TEXT NOT NULL,
    created INTEGER NOT NULL, seen INTEGER NOT NULL, expires INTEGER NOT NULL,
    status TEXT NOT NULL, member TEXT REFERENCES members(id));
  CREATE TABLE proposals (id TEXT PRIMARY KEY, member TEXT NOT NULL REFERENCES members(id),
    base INTEGER NOT NULL, version TEXT NOT NULL, draft TEXT NOT NULL, status TEXT NOT NULL, updated INTEGER NOT NULL);
  CREATE UNIQUE INDEX one_pending ON proposals(member) WHERE status='pending';
  CREATE TABLE photos (id TEXT PRIMARY KEY, owner TEXT REFERENCES members(id), bytes INTEGER NOT NULL,
    extension TEXT NOT NULL, state TEXT NOT NULL, created INTEGER NOT NULL);
`;
const treeSchema=`CREATE TABLE trees (revision INTEGER PRIMARY KEY, project TEXT NOT NULL, created INTEGER NOT NULL);`;

function database(path, schema) {
  const db=new DatabaseSync(path,{ timeout:4000 });
  const version=db.prepare('PRAGMA user_version').get().user_version;
  if (version===0) db.exec(`BEGIN; ${schema} PRAGMA user_version=1; COMMIT;`);
  else if (version!==1) { db.close(); throw new Error('Неподдерживаемая версия базы данных.'); }
  db.exec('PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;');
  return db;
}

export class Store {
  constructor(directory, admin=false) {
    this.directory=directory;
    this.pictures=join(directory,'photos');
    mkdirSync(this.pictures,{ recursive:true });
    const treePath=join(directory,'tree.sqlite');
    if (admin) database(treePath,treeSchema).close();
    this.db=admin ? database(join(directory,'activity.sqlite'),publicSchema)
      : new DatabaseSync(join(directory,'activity.sqlite'),{ timeout:4000, enableForeignKeyConstraints:true });
    if (admin) {
      this.db.prepare('ATTACH DATABASE ? AS authority').run(treePath);
      this.db.exec('PRAGMA authority.synchronous=FULL;');
    } else this.readOnly=new DatabaseSync(treePath,{ readOnly:true, timeout:4000 });
  }
  latest() {
    return (this.readOnly ?? this.db).prepare('SELECT * FROM trees ORDER BY revision DESC LIMIT 1').get();
  }
  tree(revision) { return (this.readOnly ?? this.db).prepare('SELECT * FROM trees WHERE revision=?').get(revision); }
  close() { this.readOnly?.close(); this.db.close(); }
  transaction(task) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result=task(); this.db.exec('COMMIT'); return result; }
    catch(error) { this.db.exec('ROLLBACK'); throw error; }
  }
  publish(project) {
    validateShared(project);
    return Number(this.db.prepare('INSERT INTO authority.trees(project,created) VALUES (?,?)').run(JSON.stringify(project),Date.now()).lastInsertRowid);
  }
  petition(token,name,agent) {
    const now=Date.now();
    this.db.prepare(`INSERT INTO sessions VALUES (?,?,?,?,?,?,'waiting',NULL)`).run(hash(token),name,agent,now,now,now+7*day);
  }
  session(token) {
    if (!token) return;
    const row=this.db.prepare('SELECT * FROM sessions WHERE digest=? AND expires>?').get(hash(token),Date.now());
    if (row?.status==='approved' && Date.now()-row.seen>60_000) this.db.prepare('UPDATE sessions SET seen=? WHERE digest=?').run(Date.now(),row.digest);
    return row;
  }
  sessions() {
    return this.db.prepare(`SELECT s.digest AS id,s.name,s.agent,s.created,s.seen,s.status,s.expires,m.name AS memberName,m.person
      FROM sessions s LEFT JOIN members m ON s.member=m.id ORDER BY s.created DESC LIMIT 300`).all();
  }
  approveSession(id,person) {
    this.transaction(()=>{
      const session=this.db.prepare(`SELECT * FROM sessions WHERE digest=? AND status='waiting' AND expires>?`).get(id,Date.now());
      if (!session) throw new ConflictError('Заявка уже обработана или истекла.');
      const chosen=JSON.parse(this.latest()?.project ?? '{"people":[]}').people.find(p=>p.id===person);
      if (!chosen) throw new Error('Выберите существующую карточку.');
      const name=chosen.names.display || [chosen.names.family,chosen.names.given,chosen.names.patronymic].filter(Boolean).join(' ') || session.name;
      this.db.prepare('INSERT INTO members VALUES (?,?,?) ON CONFLICT(person) DO UPDATE SET name=excluded.name').run(randomUUID(),person,name);
      const member=this.db.prepare('SELECT id FROM members WHERE person=?').get(person);
      this.db.prepare(`UPDATE sessions SET status='approved',member=?,seen=?,expires=? WHERE digest=?`).run(member.id,Date.now(),Date.now()+180*day,id);
    });
  }
  revoke(id) { this.db.prepare(`UPDATE sessions SET status='revoked' WHERE digest=?`).run(id); }
  pending(member) { return this.db.prepare(`SELECT * FROM proposals WHERE member=? AND status='pending'`).get(member); }
  proposalStatus(member) { return this.db.prepare('SELECT status FROM proposals WHERE member=? ORDER BY updated DESC LIMIT 1').get(member)?.status; }
  treeFor(member) {
    const current=this.latest(), pending=this.pending(member);
    if (!current) return { project:null, revision:0, pendingVersion:null, status:null };
    const project=JSON.parse(pending?.draft ?? current.project);
    if (pending) {
      const base=JSON.parse(this.tree(pending.base).project);
      project.view={ ...base.view,portraits:proposalPortraits(project,base) };
    }
    return { project, revision:pending?.base ?? current.revision, publication:current.revision,
      pendingVersion:pending?.version ?? null, status:pending?.status ?? this.proposalStatus(member) ?? null };
  }
  submit(member,{ revision, pendingVersion, project }) {
    return this.transaction(()=>{
      const existing=this.pending(member), current=this.latest();
      const last=!existing && pendingVersion!==null
        ? this.db.prepare('SELECT * FROM proposals WHERE member=? ORDER BY rowid DESC LIMIT 1').get(member) : undefined;
      const accepted=last?.status==='accepted' && last.version===pendingVersion && last.base===revision ? last : undefined;
      if (!current || (!accepted && ((existing?.version ?? null)!==pendingVersion || (existing && existing.base!==revision)))) throw new ConflictError('Предложение уже изменилось в другом окне. Обновите дерево.');
      if (!existing && !accepted && current.revision!==revision) throw new ConflictError('Опубликована новая версия дерева. Обновите страницу перед отправкой.');
      const record=this.tree(revision);
      if (!record) throw new ConflictError('Эта ревизия уже недоступна.');
      const latest=JSON.parse(current.project), original=JSON.parse(record.project);
      const previous=accepted ? JSON.parse(accepted.draft) : original;
      if (accepted) previous.view.portraits=proposalPortraits(previous,original);
      if (previous.id!==latest.id) throw new ConflictError('Опубликован новый проект. Обновите дерево.');
      const submitted=browserDraft(project,previous), previousIds=new Set(previous.media.map(m=>m.id));
      for (const photo of submitted.media) if (!previousIds.has(photo.id) && this.photo(photo.id)?.owner!==member) throw new Error('Фото принадлежит другому пользователю.');
      for(const m of submitted.media)if(m.motion&&this.photo(m.id)?.extension!==m.motion)throw Error('Неверный тип оригинала.');
      validateShared(submitted);
      const base=accepted ? latest : previous;
      const draft=accepted ? mergeProject(previous,submitted,latest) : submitted;
      // Keep shared portrait frames, and reconstruct the other view settings in treeFor.
      if (accepted) {
        draft.view={ ...submitted.view,portraits:draft.view.portraits };
        validateShared(draft);
      }
      const changes=[];
      mergeProject(base,draft,base,changes);
      if (!changes.length) {
        if (existing) this.db.prepare(`UPDATE proposals SET status='withdrawn',updated=? WHERE id=?`).run(Date.now(),existing.id);
      } else {
        const version=randomUUID(), json=JSON.stringify(draft);
        if (existing) this.db.prepare(`UPDATE proposals SET draft=?,version=?,updated=? WHERE id=?`).run(json,version,Date.now(),existing.id);
        else this.db.prepare(`INSERT INTO proposals VALUES (?,?,?,?,?,'pending',?)`).run(randomUUID(),member,accepted ? current.revision : revision,version,json,Date.now());
      }
      const workspace=this.treeFor(member);
      if (accepted) {
        const unseen=[];
        mergeProject(submitted,draft,submitted,unseen);
        // An old tab still has its full submitted snapshot. Give it no version for a subsequent save until it reloads.
        if (unseen.length) return { project:workspace.project,status:workspace.status,refreshRequired:true };
      }
      return workspace;
    });
  }
  proposals() {
    return this.db.prepare(`SELECT p.id,p.status,p.version,p.updated,m.name FROM proposals p JOIN members m ON p.member=m.id ORDER BY p.updated DESC LIMIT 100`).all();
  }
  proposal(id) {
    const row=this.db.prepare('SELECT * FROM proposals WHERE id=?').get(id);
    if (!row) throw new Error('Предложение не найдено.');
    const changes=[];
    mergeProject(JSON.parse(this.tree(row.base).project),JSON.parse(row.draft),JSON.parse(this.latest().project),changes);
    return { id,version:row.version,status:row.status,changes };
  }
  decide(id,version,accept) {
    return this.transaction(()=>{
      const row=this.db.prepare(`SELECT * FROM proposals WHERE id=? AND version=? AND status='pending'`).get(id,version);
      if (!row) throw new ConflictError('Предложение обновилось. Откройте его снова.');
      if (accept) {
        const base=JSON.parse(this.tree(row.base).project), draft=JSON.parse(row.draft), current=JSON.parse(this.latest().project);
        this.publish(mergeProject(base,draft,current));
      }
      this.db.prepare('UPDATE proposals SET status=?,updated=? WHERE id=?').run(accept?'accepted':'rejected',Date.now(),id);
    });
  }
  photo(id) { return this.db.prepare("SELECT * FROM photos WHERE id=? AND state='ready'").get(id); }
  reservePhoto(id,member,bytes,extension) {
    const used=this.db.prepare('SELECT COALESCE(SUM(bytes),0) AS total, COALESCE(SUM(CASE WHEN owner=? THEN bytes ELSE 0 END),0) AS personal FROM photos').get(member);
    if (used.total+bytes>50*1024**3 || (member && used.personal+bytes>8*1024**3)) throw new Error('Достигнут лимит места для фотографий.');
    this.db.prepare("INSERT INTO photos VALUES (?,?,?,?,'writing',?)").run(id,member,bytes,extension,Date.now());
  }
  readyPhoto(id) { this.db.prepare("UPDATE photos SET state='ready' WHERE id=?").run(id); }
  forgetPhoto(id) { this.db.prepare('DELETE FROM photos WHERE id=?').run(id); }
  canReadPhoto(id,member) {
    const meta=this.photo(id);
    if (!meta) return;
    if (meta.owner===member || JSON.parse(this.latest()?.project ?? '{"media":[]}').media.some(m=>m.id===id)) return meta;
  }
}
