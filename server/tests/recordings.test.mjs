import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import {excludedRecording} from '../dist/songRules.js';
import {genreMatch} from '../dist/classification.js';
import {resolveTrack} from '../dist/catalog.js';

test('Proyectos de versiones y señales de IA en créditos, pista y edición',()=>{
  for(const item of [
    {artist:'Nación de Covers'}, {artist:{name:'Another Cover Band'}},
    {contributors:[{name:'Synthetic AI Covers'}]}, {credits:['Tributo a X']},
    {title:'Tema (creado con IA)'},{album:{is_ai_generated:true}},
    {is_ai_generated:'1'}, {artist:{aiGenerated:true}}, {title_version:'AI-generated'}
  ])assert.equal(excludedRecording(item),true,JSON.stringify(item));
  for(const item of [{artist:'CHVRCHES',name:'Cover Me'}, {artist:'Air',is_ai_generated:false}, {label:'Records DK'}])
    assert.equal(excludedRecording(item),false);
});

test('Ni el artista ni varias listas pueden saltarse la verificación del álbum',async t=>{
  const labels=['Reggaetón','Rap/Hip Hop','Latino'];
  t.mock.method(axios,'get',async url=>({data:{genres:{data:(url.endsWith('/2')?['Latino']:labels).map(name=>({name}))}}}));
  const song={selectionGenre:'vallenato',sources:8,artistSources:10};
  const track={name:'Tema',artist:'Silvestre Dangond'};
  assert.equal(await genreMatch(song,track,1),false);
  assert.equal(await genreMatch(song,track),false);
  assert.equal(await genreMatch(song,{...track,artist:'Desconocido'},2),false);
  assert.equal(await genreMatch({...song,selectionGenre:'reggaeton'},{...track,artist:'Nicky Jam'},1),true);
});

test('Descartar una edición marcada aunque el género coincida, también sin selección de género',async t=>{
  t.mock.method(axios,'get',async url=>{
    const id=Number(url.split('/').pop());
    if(url.includes('/track/'))return {data:{id,title:'Tema',artist:{name:'Grupo'},album:{id},preview:'https://cdnt-preview.dzcdn.net/fake'}};
    return {data:{is_ai_generated:id===91,genres:{data:[{name:'Rock'}]}}};
  });
  t.mock.method(axios,'head',async()=>({status:200,headers:{}}));
  for(const selectionGenre of [undefined,'rock']){
    const song={name:'Tema',artist:'Grupo',id:'91',selectionGenre};
    assert.equal(await resolveTrack(song),undefined);
    assert.equal((await resolveTrack({...song,references:['91','92']}))?.id,'92');
  }
});
