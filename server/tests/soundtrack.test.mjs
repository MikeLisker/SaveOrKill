import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import {genreMatch} from '../dist/classification.js';
import {GENRE_ARTISTS} from '../dist/deezer.js';

test('Soundtrack reconoce bandas sonoras y limita las excepciones infantiles a la serie', async t=>{
  const labels=['Películas/Juegos','Scores Videojuegos','Infantil','Infantil','Pop','Infantil'];
  t.mock.method(axios,'get',async url=>({data:{genres:{data:[{name:labels[Number(url.split('/').pop())-1]}]}}}));
  const check=(artist,albumName,id)=>genreMatch({selectionGenre:'soundtrack'},{artist,name:'Tema',albumName},id);
  for(const name of ['Toby Fox','Murray Gold','The Backyardigans','Jeremy Zuckerman','Yuki Kajiura']){
    assert.ok(GENRE_ARTISTS.soundtrack.includes(name));
  }
  assert.ok(await check('Yuki Kajiura','Sword Art Online',1));
  assert.ok(await check('Toby Fox','Undertale',2));
  assert.ok(await check('The Backyardigans','The Backyardigans: Born to Play',3));
  assert.equal(await check('The Wiggles','Nursery Rhymes',4),false);
  assert.equal(await check('Toby Fox','Otros',5),false);
  assert.equal(await check('Otros','The Backyardigans',6),false);
});
