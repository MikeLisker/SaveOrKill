// Conservar la interfaz anterior y utilizar el mismo motor que las salas.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const [mode,value,rounds='3',size='3']=process.argv.slice(2);
if(!mode||!value){
  console.log('Uso: node dist/cli-test.js genre rock 10 3');
  process.exitCode=1;
}else{
  const result=spawnSync(process.execPath,[fileURLToPath(new URL('../qa-music.mjs',import.meta.url)),mode,value,'1',rounds,size],{stdio:'inherit'});
  process.exitCode=result.status??1;
}
