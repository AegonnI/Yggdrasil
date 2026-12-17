import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RecentProjects} from '../dist/recent-projects.js';

test('recent projects remember the last directory, reopen by exact path and retain newer history', async () => {
  const dir=await mkdtemp(join(tmpdir(),'ygg-recent-'));
  try {
    const file=join(dir,'history.json'), home=new RecentProjects(file);
    const first=join(dir,'one','Family.ygg'), second=join(dir,'two','Family.ygg');
    await home.load(); assert.deepEqual(home.list(),[]);
    await home.remember(first); await home.remember(second); await home.remember(first);
    const loaded=new RecentProjects(file); await loaded.load();
    assert.deepEqual(loaded.list().map(item=>item.path),[first,second]);
    assert.equal(loaded.directory(),join(dir,'one'));
    assert.equal(loaded.find(first),first);
    assert.equal(loaded.find(join(dir,'unknown.ygg')),undefined);
    const newer=JSON.stringify({schemaVersion:2,paths:[first]});
    await writeFile(file,newer);
    const old=new RecentProjects(file); await old.load(); await old.remember(second);
    assert.equal(await readFile(file,'utf8'),newer);
  } finally { await rm(dir,{recursive:true,force:true}); }
});
