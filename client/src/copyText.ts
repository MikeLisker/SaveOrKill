// En HTTP local, Safari puede requerir una selección real durante el toque.
export async function copyText(text:string){
  if(navigator.clipboard?.writeText){
    try{await navigator.clipboard.writeText(text);return true}catch{/* probar la selección */}
  }
  const previous=document.activeElement;
  const field=document.createElement('textarea');
  field.value=text;
  field.readOnly=true;
  field.style.cssText='position:fixed;left:0;top:0;font-size:16px;opacity:0;pointer-events:none';
  document.body.append(field);
  try{
    field.focus({preventScroll:true});
    field.select();
    field.setSelectionRange(0,text.length);
    if(document.execCommand('copy'))return true;
  }catch{/* ofrecer copia manual */}
  finally{
    field.remove();
    if(previous instanceof HTMLElement)previous.focus({preventScroll:true});
  }
  window.prompt('Mantén pulsado el texto para copiarlo',text);
  return false;
}
