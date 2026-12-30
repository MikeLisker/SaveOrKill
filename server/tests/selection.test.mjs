import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import {periodMatch,genreMatch,supportsGenre} from '../dist/classification.js';
import {artistWeight,artists,expiresSoon} from '../dist/musicEngine.js';
import {recency,selectionHistory,rememberRound} from '../dist/artistMode.js';
import {periodSongs} from '../dist/catalog.js';

test('Believe en 1998, incluso si aparece reeditada en 2022',async()=>{
 const song={artist:'Cher',name:'Believe',releaseYear:2022};
 assert.equal(periodMatch(song,'2022-02-03'),false);
 assert.equal(periodMatch({...song,releaseYear:1998},'2022-02-03'),true);
 for(const decade of [true,false]){
   const rows=await periodSongs(decade?2020:2022,decade);
   assert.ok(rows.length>30);
   assert.ok(!rows.some(x=>x.artist==='Cher'&&x.name==='Believe'));
 }
 assert.equal(periodMatch({artist:'X',name:'Sin referencias',releaseYear:2022},'1980-01-01'),false);
});
test('Una sola lista no convierte reggae o folk en pop ni pop en rock',async t=>{
 const labels=['Reggae','Folk','Pop','Pop','Rock','Rap/Hip Hop'];
 t.mock.method(axios,'get',async url=>({data:{genres:{data:[{name:labels[Number(url.split('/').pop())-1]}]}}}));
 for(const [id,g,ok] of [[1,'pop',false],[2,'pop',false],[3,'rock',false],[4,'pop',true],[5,'rock',true],[6,'colombiano',false]]){
   assert.equal(await genreMatch({selectionGenre:g,artistSources:3},{name:'A',artist:'B'},id),ok);
 }
 assert.ok(!supportsGenre({artist:'Silvestre Dangond',name:'Vivir Bailando'},'reggaeton'));
 assert.ok(!supportsGenre({artist:'KAROL G',name:'X'},'colombiano'));
 assert.ok(!supportsGenre({artist:'Grupo',name:'X',credits:['Maluma']},'colombiano'));
});
test('El título y los créditos cuentan para las colaboraciones',()=>{
 for(const s of [{artist:'Miley Cyrus',name:'Prisoner (feat. Dua Lipa)'},{artist:'Otra',name:'X',credits:['Dua Lipa']},{artist:'Otra;Dua Lipa',name:'Z'}])
   assert.ok(artists(s).includes('dua lipa'));
 assert.equal(artistWeight(3),.05);
 assert.equal(artistWeight(2),0);
});
test('Las selecciones intermedias no envejecen la memoria del género',()=>{
 const room={},s={artist:'Grupo',name:'Primera'};
 for(const g of ['vallenato','reggaeton','pop','country','folk','rock']){
   rememberRound(room,[s],true,new Map([['genre:'+g,[s]]]));
 }
 assert.equal(recency(s,selectionHistory(room,'genre:vallenato')),0);
 assert.equal(recency(s,selectionHistory({},'genre:vallenato')),1);
});
test('Reconoce el vencimiento de los enlaces sin esperar a pulsar siguiente',()=>{
 for(const seconds of [60,900])assert.equal(expiresSoon({previewUrl:'https://example.org/x?hdnea=exp='+Math.floor(Date.now()/1000+seconds)}),seconds===60);
});

test('No lee ft dentro de un nombre como Swift',()=>{
 assert.deepEqual(artists({artist:'Taylor Swift',name:'Taylor Swift Song'}),['taylor swift']);
});
