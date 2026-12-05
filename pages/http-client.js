'use strict';
// The published frontend and its room service are on separate HTTPS origins.
globalThis.questStoragePrefix='perekat:https:v1:';
globalThis.questFetch=async function roomRequest(path,options={}) {
  const service='https://detectiveges2-rooms.r-ahunzanof.workers.dev';
  const url=new URL(path,service);
  if(url.origin!==service||!url.pathname.startsWith('/api/'))throw Error('Неизвестный адрес комнаты.');
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  if(options.signal?.aborted)cancel();
  else options.signal?.addEventListener('abort',cancel,{once:true});
  const timer=setTimeout(()=>controller.abort(),30000);
  try{
    const response=await fetch(url,{...options,credentials:'omit',cache:'no-store',signal:controller.signal});
    if([502,503,504].includes(response.status))throw Error('unavailable');
    return response;
  }catch(cause){
    if(options.signal?.aborted)throw cause;
    throw Object.assign(new Error('Не удалось связаться с сервером игры.'),{
      cause,roomMessage:'Не удалось связаться с сервером игры. Проверьте подключение и повторите отправку.'
    });
  }finally{clearTimeout(timer);options.signal?.removeEventListener('abort',cancel);}
};
