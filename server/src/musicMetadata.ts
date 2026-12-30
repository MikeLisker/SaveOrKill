import axios, {type AxiosRequestConfig} from 'axios';

// Reserva de salida común para que dos catálogos de Versus no agoten la cuota.
let next=0;
let resumeAt=0;
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
export async function musicMetadata(url:string,config:AxiosRequestConfig){
  for(let i=0;i<2;i++){
    if(!process.env.NODE_TEST_CONTEXT){
      const slot=Math.max(next,Date.now(),resumeAt);
      next=slot+200;
      await sleep(slot-Date.now());
      if(Date.now()<resumeAt)await sleep(resumeAt-Date.now());
    }
    try{
      const response=await axios.get(url,config);
      if(response.data?.error?.code!==4)return response;
    }catch(e){
      if(!axios.isAxiosError(e)||e.response?.status!==429)throw e;
    }
    resumeAt=Date.now()+3000;
  }
  throw new Error('Cuota temporal de Deezer');
}
