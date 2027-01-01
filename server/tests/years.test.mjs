import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {songKey,validVersion} from '../dist/songRules.js';
import {yearPlaylistMap} from '../dist/deezer.js';

test('Cada año contiene 100 temas distintos con referencias, sin audio',()=>{
  for(let year=1960;year<=2026;year++){
    const rows=JSON.parse(readFileSync(new URL('../data/years/'+year+'.json',import.meta.url),'utf8'));
    assert.equal(rows.length,100,String(year));
    assert.equal(new Set(rows.map(songKey)).size,100,String(year));
    for(const row of rows){
      assert.ok(validVersion(row.name),year+' '+row.name);
      assert.ok(row.refs[yearPlaylistMap[year]]||Object.keys(row.refs).length>=2,year+' '+row.name);
      assert.ok(Object.values(row.refs).every(id=>/^\d+$/.test(id)));
      assert.equal(row.previewUrl,undefined);
    }
  }
});
