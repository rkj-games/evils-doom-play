/** One owner for browser suspension, utility dialogs, input release and resume. */
export function createLifecycle({target=globalThis.window,page=globalThis.document,
  releaseInputs=()=>{},setInputSuppressed=()=>{},onSuspend=()=>{},onResume=()=>{},onPageShow=()=>{}}={}) {
  const leases=new Set(),subscribers=new Set(),removers=[];
  let disposed=false,active,pageActive=true,focused=page?.hasFocus?.()??true;
  const safely=(fn,...args)=>{try{fn(...args);}catch{}};
  const state=reason=>({reason,active:!disposed&&pageActive&&focused&&!page?.hidden&&!leases.size,
    hidden:!!page?.hidden,blocked:!!leases.size});
  function publish(reason){
    const next=state(reason);
    if(next.active!==active){active=next.active;safely(releaseInputs);safely(setInputSuppressed,!active);safely(active?onResume:onSuspend,next);}
    for(const fn of subscribers)safely(fn,next);
  }
  function listen(node,event,fn){node?.addEventListener(event,fn);removers.push(()=>node?.removeEventListener(event,fn));}
  listen(page,'visibilitychange',()=>publish('visibility'));
  listen(target,'pagehide',event=>{pageActive=false;publish(event.persisted?'cached-hide':'cold-hide');});
  listen(target,'pageshow',event=>{pageActive=true;focused=page?.hasFocus?.()??true;safely(releaseInputs);
    safely(onPageShow,{preserved:event.persisted===true,cold:event.persisted!==true});publish(event.persisted?'cached-show':'cold-show');});
  listen(target,'blur',()=>{focused=false;publish('blur');});
  listen(target,'focus',()=>{focused=true;publish('focus');});
  active=state('initial').active;
  if(!active){safely(releaseInputs);safely(setInputSuppressed,true);safely(onSuspend,state('initial'));}
  return {get active(){return active;},get suspended(){return !active;},
    acquire(reason='feedback'){
      if(disposed)throw Error('Lifecycle is disposed');
      const token=Symbol(reason);leases.add(token);publish(reason);let done=false;
      return ()=>{if(done||disposed)return;done=true;leases.delete(token);publish(reason+'-close');};
    },
    subscribe(fn){subscribers.add(fn);return()=>subscribers.delete(fn);},
    destroy(){if(disposed)return;disposed=true;publish('destroy');for(const remove of removers)remove();subscribers.clear();leases.clear();}
  };
}
